/**
 * Importação e classificação de extratos bancários (OFX).
 * Classificação usa códigos SPED referenciais + subcontas por cliente.
 */
const { pool } = require('../../config/database');
const { splitTransactions, parseOfxAccountInfo, periodoDosMovimentos } = require('../../utils/ofxParse');
const { parsePlanilhaExtrato, planilhaParaOfx } = require('./extrato-planilha.parser');
const {
  assertEmpresa,
  competenciaParam,
  competenciaFromDate,
  round2,
} = require('./contabilidade.helpers');

function competenciaLabel(data) {
  const c = competenciaFromDate(data);
  if (!c) return null;
  return `${c.slice(0, 4)}-${c.slice(4, 6)}`;
}
const planoContasService = require('./plano-contas.service');
const contaBancariaService = require('./conta-bancaria.service');
const lancamentoService = require('./lancamento.service');
const subledgerService = require('./subledger/subledger.service');
const { SPED_REF } = require('./sped-referencial.constants');
const {
  extrairFavorecido,
  extrairDocumento,
  pareceServicoPf,
  montarDescricaoSimples,
  cortarDescricaoSimples,
} = require('./extrato-favorecido.helpers');
const { classificarResidualIa } = require('./extrato-ia-classificar');
const {
  garantirPlanoReconstrucaoGerencial,
  faixaDaSugestao,
  categoriaPorMovimento,
  contaProvisoriaPorRegra,
} = require('./plano-reconstrucao-gerencial');

/** Filtro de período: sem `mes` processa/lista tudo (histórico completo do OFX). */
function aplicarFiltroData(sql, params, { ano, mes }, alias = '') {
  const col = alias ? `${alias}.data` : 'data';
  if (ano && mes) {
    const comp = competenciaParam(ano, mes);
    const ini = `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`;
    const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
    params.push(ini, fim);
    sql += ` AND ${col} >= $${params.length - 1}::date AND ${col} <= $${params.length}::date`;
  } else if (ano) {
    params.push(`${ano}-01-01`, `${ano}-12-31`);
    sql += ` AND ${col} >= $${params.length - 1}::date AND ${col} <= $${params.length}::date`;
  }
  return sql;
}

async function movimentoJaExiste(client, contaBancariaId, m) {
  if (m.idExterno) {
    const r = await client.query(
      `SELECT id FROM extrato_movimento
       WHERE conta_bancaria_id = $1 AND id_externo = $2 LIMIT 1`,
      [contaBancariaId, m.idExterno]
    );
    // FITID é a identidade bancária. Dois lançamentos podem ter mesma data,
    // valor e memo e ainda serem operações reais distintas.
    return r.rowCount > 0;
  }
  const r2 = await client.query(
    `SELECT id FROM extrato_movimento
     WHERE conta_bancaria_id = $1 AND data = $2 AND valor = $3 AND tipo = $4
       AND lower(trim(coalesce(descricao, ''))) = lower(trim(coalesce($5, '')))
     LIMIT 1`,
    [contaBancariaId, m.data, m.valor, m.tipo, m.descricao || '']
  );
  return r2.rowCount > 0;
}

function shapeMovimento(row) {
  return {
    id: row.id,
    contaBancariaId: row.conta_bancaria_id,
    data: row.data,
    valor: Number(row.valor),
    tipo: row.tipo,
    descricao: row.descricao,
    idExterno: row.id_externo,
    status: row.status,
    contaDebitoId: row.conta_debito_id,
    contaCreditoId: row.conta_credito_id,
    lancamentoId: row.lancamento_id,
    arquivoOrigem: row.arquivo_origem,
    motivo: row.motivo,
    confianca: row.confianca,
    classificacaoOrigem: row.classificacao_origem || 'nao_classificado',
    classificacaoFaixa: row.classificacao_faixa || 'sem_classificacao',
    classificacaoCategoria: row.classificacao_categoria || null,
    documentacaoStatus: row.documentacao_status || 'sem_documento',
    incluirValuation: row.incluir_valuation !== false,
    confirmadoEm: row.confirmado_em || null,
    descricaoSimples: row.descricao_simples
      || montarDescricaoSimples({ descricao: row.descricao, tipo: row.tipo }),
  };
}

function enriquecerClassificacao(mov, cls) {
  if (!cls) return null;
  return {
    ...cls,
    descricaoSimples: montarDescricaoSimples(mov, { regraNome: cls.regraNome }),
  };
}

async function contaBancoDoMovimento(empresaId, mov, client) {
  if (mov.banco_plano_id) return mov.banco_plano_id;
  const cb = await client.query('SELECT * FROM conta_bancaria WHERE id = $1', [mov.conta_bancaria_id]);
  const row = cb.rows[0];
  if (!row) throw new Error('Conta bancária do movimento não encontrada.');
  const conta = await planoContasService.ensureContaBanco(empresaId, row, client);
  await client.query('UPDATE conta_bancaria SET conta_plano_id = $1 WHERE id = $2', [conta.id, row.id]);
  return conta.id;
}

async function resolverContaClassificacao(empresaId, referencialCodigo, {
  bancoContaId,
  despesaSlug,
  despesaNome,
}, client) {
  if (referencialCodigo === SPED_REF.BANCO_MOVIMENTO) {
    if (!bancoContaId) throw new Error('Conta bancária do extrato não vinculada ao plano.');
    return bancoContaId;
  }
  const conta = await planoContasService.resolveContaPorReferencial(empresaId, referencialCodigo, {
    slug: despesaSlug || null,
    descricao: despesaNome || null,
    client,
  });
  return conta.id;
}

/**
 * Grupos "balde genérico" — palpite → SUGERIDO. Receita de mercadorias com nome
 * no memo NÃO entra aqui (auto-lança).
 */
const REF_GENERICO = new Set([
  SPED_REF.RECEITA_SERVICOS,
  SPED_REF.OUTRAS_RECEITAS,
  SPED_REF.DESP_OPER_OUTRAS,
  SPED_REF.DESP_ADMIN_OUTRAS,
  SPED_REF.FORNECEDORES,
]);

function nomeClaro(fav) {
  const n = String(fav || '').trim();
  if (!n || /^sem nome$/i.test(n)) return false;
  return n.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 3;
}

function ehReceitaRef(credRef) {
  return credRef === SPED_REF.RECEITA_MERCADORIAS
    || credRef === SPED_REF.RECEITA_SERVICOS
    || credRef === SPED_REF.OUTRAS_RECEITAS;
}

/** Crédito OFX = entrada no banco (D banco). Débito OFX = saída (C banco). */
function regraNaDirecaoDoMovimento(regra, tipo) {
  const debRef = regra.conta_debito_referencial || regra.contaDebitoReferencial;
  const credRef = regra.conta_credito_referencial || regra.contaCreditoReferencial;
  const banco = SPED_REF.BANCO_MOVIMENTO;
  const entrada = debRef === banco && credRef !== banco;
  const saida = credRef === banco && debRef !== banco;
  if (tipo === 'C' && saida) return false;
  if (tipo === 'D' && entrada) return false;
  return true;
}

async function partidasPorRegra(empresaId, mov, regra, bancoContaId, client) {
  const debRef = regra.conta_debito_referencial || regra.contaDebitoReferencial;
  const credRef = regra.conta_credito_referencial || regra.contaCreditoReferencial;
  const provisoria = contaProvisoriaPorRegra(mov, regra);
  const opts = {
    bancoContaId,
    despesaSlug: provisoria.slug,
    despesaNome: provisoria.descricao,
  };

  if (debRef === SPED_REF.BANCO_MOVIMENTO) {
    const contaCreditoId = await resolverContaClassificacao(empresaId, provisoria.referencial, opts, client);
    return { contaDebitoId: bancoContaId, contaCreditoId };
  }
  if (credRef === SPED_REF.BANCO_MOVIMENTO) {
    const contaDebitoId = await resolverContaClassificacao(empresaId, provisoria.referencial, opts, client);
    return { contaDebitoId, contaCreditoId: bancoContaId };
  }
  const contaDebitoId = await resolverContaClassificacao(empresaId, debRef, opts, client);
  const contaCreditoId = await resolverContaClassificacao(empresaId, credRef, opts, client);
  return { contaDebitoId, contaCreditoId };
}

async function classificarMovimento(empresaId, mov, regras, bancoContaId, client, empresaCnpj) {
  const texto = `${mov.descricao || ''}`;

  // Transferência entre contas da própria empresa: o CNPJ no MEMO é o da própria
  // empresa → não é receita nem despesa, vai para conta transitória.
  if (empresaCnpj && bancoContaId) {
    const { cnpj } = extrairDocumento(texto);
    if (cnpj && cnpj === empresaCnpj) {
      const transit = await planoContasService.resolveContaPorReferencial(empresaId, SPED_REF.TRANSITORIA, {
        slug: 'gerencial:ofx:transferencia-provavel',
        descricao: 'Transferências prováveis entre contas — a conciliar',
        client,
      });
      const baseTransf = { regraNome: 'Transferência própria', status: 'sugerido', confianca: 95, motivo: 'Transferência provável entre contas próprias — confirmar' };
      return mov.tipo === 'C'
        ? { contaDebitoId: bancoContaId, contaCreditoId: transit.id, ...baseTransf }
        : { contaDebitoId: transit.id, contaCreditoId: bancoContaId, ...baseTransf };
    }
  }

  for (const regra of regras) {
    const debRef = regra.conta_debito_referencial || regra.contaDebitoReferencial;
    const credRef = regra.conta_credito_referencial || regra.contaCreditoReferencial;
    if (!debRef || !credRef) continue;
    try {
      const re = new RegExp(regra.padrao.replace('(?i)', ''), 'i');
      if (!re.test(texto)) continue;
      if (!regraNaDirecaoDoMovimento(regra, mov.tipo)) continue;
      if (regra.somentePf && !pareceServicoPf(texto, extrairFavorecido(texto))) continue;
      const partidas = await partidasPorRegra(empresaId, mov, regra, bancoContaId, client);
      const alvo = debRef === SPED_REF.BANCO_MOVIMENTO ? credRef : debRef;
      const fav = extrairFavorecido(texto);
      const ehReceita = ehReceitaRef(credRef);
      // Regra interna sugere; só uma ação humana muda para `classificado`.
      // Mesmo 95% não é comprovante e não deve entrar no razão sozinho.
      let status = 'sugerido';
      let confianca = 90;
      if (alvo === SPED_REF.RECEITA_MERCADORIAS || alvo === SPED_REF.ESTOQUE_MERCADORIAS) {
        confianca = nomeClaro(fav) ? 90 : 70;
      } else if (REF_GENERICO.has(alvo)) {
        confianca = 70;
      }
      return {
        ...partidas,
        regraId: regra.id,
        regraNome: regra.nome,
        status,
        confianca,
        motivo: ehReceita ? 'Receita sem nota fiscal' : (status === 'sugerido' ? 'Conferir — favorecido' : null),
      };
    } catch {
      /* regex ou conta inválida — ignora */
    }
  }

  const fav = extrairFavorecido(mov.descricao);
  const bancoId = bancoContaId;

  if (mov.tipo === 'C' && bancoId) {
    const claro = nomeClaro(fav);
    const cliente = await planoContasService.resolveContaPorReferencial(empresaId, SPED_REF.OUTRAS_RECEITAS, {
      slug: 'gerencial:ofx:entrada-a-esclarecer',
      descricao: 'Possível receita OFX — sem documento',
      client,
    });
    return {
      contaDebitoId: bancoId,
      contaCreditoId: cliente.id,
      regraNome: 'Possível receita OFX',
      status: 'sugerido',
      confianca: claro ? 75 : 55,
      motivo: 'Sem documento: confirmar se é receita, baixa de cliente ou transferência',
    };
  }
  if (mov.tipo === 'D' && bancoId) {
    const { cnpj } = extrairDocumento(texto);
    const cnpjTerceiro = cnpj && cnpj !== empresaCnpj;
    const ref = pareceServicoPf(texto, fav) ? SPED_REF.DESP_ADMIN_OUTRAS : SPED_REF.DESP_OPER_OUTRAS;
    const despesa = await planoContasService.resolveContaPorReferencial(empresaId, ref, {
      slug: 'gerencial:ofx:saida-a-esclarecer',
      descricao: 'Possível despesa OFX — sem documento',
      client,
    });
    const claro = nomeClaro(fav);
    return {
      contaDebitoId: despesa.id,
      contaCreditoId: bancoId,
      regraNome: 'Possível despesa OFX',
      status: 'sugerido',
      confianca: cnpjTerceiro && claro ? 80 : 55,
      motivo: cnpjTerceiro
        ? 'CNPJ identificado, mas sem comprovante: confirmar despesa ou baixa de fornecedor'
        : 'Sem documento: confirmar natureza da saída',
    };
  }
  return null;
}

async function importarOfx(userId, empresaId, { contaBancariaId, conteudo, arquivoNome }) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (!conteudo) throw new Error('Conteúdo OFX vazio.');

  await planoContasService.inicializarPlanoEmpresa(empresaId);
  await planoContasService.sincronizarReferencialDoJson(empresaId);
  await planoContasService.atualizarRegrasPadraoExtrato(empresaId);
  await planoContasService.sincronizarSinteticasFaltantes(empresaId);
  await planoContasService.sincronizarTiposContasReferencial(empresaId);
  await garantirPlanoReconstrucaoGerencial(empresaId, pool);

  let contaId = contaBancariaId;
  if (!contaId) {
    const info = parseOfxAccountInfo(conteudo);
    const contas = await contaBancariaService.listar(userId, empresaId);
    const existente = contas.find((c) => c.numero === info.conta);
    if (existente) {
      contaId = existente.id;
      const bancoCodigo = info.bancoCodigo || info.bancoId;
      const bancoNome = planoContasService.nomeBanco(bancoCodigo, info.bancoNome || info.org);
      await planoContasService.ensureContaBanco(empresaId, {
        bancoCodigo,
        bancoNome,
        numero: existente.numero,
        agencia: existente.agencia,
      });
    } else {
      const bancoCodigo = info.bancoCodigo || info.bancoId;
      const bancoNome = planoContasService.nomeBanco(bancoCodigo, info.bancoNome || info.org);
      const nova = await contaBancariaService.criar(userId, empresaId, {
        bancoCodigo,
        bancoNome,
        agencia: info.agencia,
        numero: info.conta || `conta-${Date.now()}`,
        descricao: bancoNome,
      });
      contaId = nova.id;
    }
  }

  const movimentos = splitTransactions(conteudo);
  if (!movimentos.length) throw new Error('Nenhum movimento válido encontrado no OFX.');
  const periodo = periodoDosMovimentos(movimentos, conteudo);

  const client = await pool.connect();
  let inseridos = 0;
  let duplicados = 0;
  const porCompetencia = {};
  const ocorrenciasFitid = new Map();
  try {
    await client.query('BEGIN');
    for (const original of movimentos) {
      // Alguns bancos reutilizam o mesmo FITID em operações distintas. O sufixo é determinístico por ordem
      // no arquivo: preserva as duas linhas e mantém reimport idempotente.
      const baseFitid = String(original.idExterno || '');
      const ocorrencia = (ocorrenciasFitid.get(baseFitid) || 0) + 1;
      ocorrenciasFitid.set(baseFitid, ocorrencia);
      const m = ocorrencia > 1
        ? { ...original, idExterno: `${baseFitid}#dup${ocorrencia}` }
        : original;
      if (await movimentoJaExiste(client, contaId, m)) {
        duplicados += 1;
        continue;
      }
      const r = await client.query(
        `INSERT INTO extrato_movimento
          (conta_bancaria_id, empresa_id, data, valor, tipo, descricao, id_externo, arquivo_origem, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pendente')
         ON CONFLICT (conta_bancaria_id, id_externo) DO NOTHING
         RETURNING id, data`,
        [contaId, empresaId, m.data, m.valor, m.tipo, m.descricao, m.idExterno, arquivoNome || null]
      );
      if (r.rowCount) {
        inseridos += 1;
        const comp = competenciaLabel(r.rows[0].data);
        if (comp) porCompetencia[comp] = (porCompetencia[comp] || 0) + 1;
      } else {
        duplicados += 1;
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // A classificação (regras + IA GPT-5) roda depois, em segundo plano, para não
  // travar a requisição do upload. A tela acompanha ao vivo via job de classificação.
  return {
    contaBancariaId: contaId,
    totalParseados: movimentos.length,
    inseridos,
    duplicados,
    pendentes: inseridos,
    porCompetencia,
    periodo,
    arquivoNome: arquivoNome || null,
    lancamentosGerados: 0,
    totalSugeridos: 0,
    mensagem: inseridos > 0
      ? `${inseridos} movimento(s) importado(s). Pronto para classificar sem IA.`
      : 'Nenhum movimento novo — tudo já estava importado.',
  };
}

async function importarArquivo(userId, empresaId, {
  contaBancariaId, conteudo, conteudoBase64, arquivoNome, formato,
}) {
  const extensao = String(formato || arquivoNome?.split('.').pop() || 'ofx').toLowerCase();
  if (extensao === 'ofx') {
    return importarOfx(userId, empresaId, { contaBancariaId, conteudo, arquivoNome });
  }
  if (!['xlsx', 'xls', 'csv'].includes(extensao)) {
    throw new Error('Formato inválido. Use OFX ou planilha Asaas em XLSX, XLS ou CSV.');
  }
  let buffer;
  try {
    buffer = Buffer.from(String(conteudoBase64 || ''), 'base64');
  } catch {
    throw new Error('Não foi possível ler a planilha bancária.');
  }
  const parsed = parsePlanilhaExtrato(buffer, arquivoNome);
  const resultado = await importarOfx(userId, empresaId, {
    contaBancariaId,
    conteudo: planilhaParaOfx(parsed),
    arquivoNome,
  });
  return { ...resultado, formato: extensao, layout: parsed.layout, aba: parsed.aba };
}

async function resumoExtrato(userId, empresaId, { ano } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `
    SELECT
      to_char(data, 'YYYY-MM') AS competencia,
      status,
      COUNT(*)::int AS qtd
    FROM extrato_movimento
    WHERE empresa_id = $1`;
  const params = [empresaId];
  if (ano) {
    params.push(`${ano}-01-01`, `${ano}-12-31`);
    sql += ` AND data >= $2::date AND data <= $3::date`;
  }
  sql += ` GROUP BY to_char(data, 'YYYY-MM'), status ORDER BY competencia`;

  const r = await pool.query(sql, params);
  const meses = {};
  let totalPendentes = 0;
  let totalSugeridos = 0;
  let totalClassificados = 0;
  let totalConciliados = 0;
  for (const row of r.rows) {
    if (!meses[row.competencia]) {
      meses[row.competencia] = {
        pendente: 0, sugerido: 0, classificado: 0, conciliado: 0, total: 0,
      };
    }
    const raw = row.status;
    let st = 'pendente';
    if (raw === 'classificado') st = 'classificado';
    else if (raw === 'conciliado' || raw === 'lancado') st = 'conciliado';
    else if (raw === 'sugerido') st = 'sugerido';
    meses[row.competencia][st] += row.qtd;
    meses[row.competencia].total += row.qtd;
    if (st === 'pendente') totalPendentes += row.qtd;
    if (st === 'sugerido') totalSugeridos += row.qtd;
    if (st === 'classificado') totalClassificados += row.qtd;
    if (st === 'conciliado') totalConciliados += row.qtd;
  }
  return {
    meses: Object.entries(meses).map(([competencia, counts]) => ({ competencia, ...counts })),
    totalPendentes,
    totalSugeridos,
    totalClassificados,
    totalConciliados,
  };
}

async function listarMovimentos(userId, empresaId, { ano, mes, status, limite = 5000 } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `
    SELECT em.*, d.codigo AS deb_codigo, d.descricao AS deb_nome,
           c.codigo AS cred_codigo, c.descricao AS cred_nome,
           cb.conta_plano_id AS banco_conta_id,
           b.codigo AS banco_codigo_contabil, b.descricao AS banco_nome_contabil
    FROM extrato_movimento em
    JOIN conta_bancaria cb ON cb.id = em.conta_bancaria_id
    LEFT JOIN empresa_plano_conta d ON d.id = em.conta_debito_id
    LEFT JOIN empresa_plano_conta c ON c.id = em.conta_credito_id
    LEFT JOIN empresa_plano_conta b ON b.id = cb.conta_plano_id
    WHERE em.empresa_id = $1`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano, mes }, 'em');
  if (status) {
    params.push(status);
    sql += ` AND em.status = $${params.length}`;
  }
  params.push(Math.min(Math.max(Number(limite) || 5000, 1), 10000));
  sql += ` ORDER BY em.data DESC, em.id DESC LIMIT $${params.length}`;

  const r = await pool.query(sql, params);
  return r.rows.map((row) => ({
    ...shapeMovimento(row),
    debito: row.deb_codigo ? `${row.deb_codigo} ${row.deb_nome}` : null,
    credito: row.cred_codigo ? `${row.cred_codigo} ${row.cred_nome}` : null,
    bancoContaId: row.banco_conta_id ? Number(row.banco_conta_id) : null,
    bancoCodigo: row.banco_codigo_contabil || null,
    bancoNome: row.banco_nome_contabil || null,
    iaModelo: row.ia_modelo || null,
  }));
}

/** Passe `usarIa: true` para consultar o GPT-5 no residual. */
async function classificarLote(userId, empresaId, { ano, mes, usarIa = false } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const empresaCnpj = String(empresa.cnpj || '').replace(/\D/g, '');

  await planoContasService.sincronizarReferencialDoJson(empresaId);
  await planoContasService.atualizarRegrasPadraoExtrato(empresaId);
  await planoContasService.sincronizarSinteticasFaltantes(empresaId);
  await planoContasService.sincronizarTiposContasReferencial(empresaId);

  const regrasRows = await pool.query(
    `SELECT * FROM regra_classificacao_extrato
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY prioridade, id`,
    [empresaId]
  );
  const regras = regrasRows.rows;

  let sql = `
    SELECT em.*, cb.conta_plano_id AS banco_plano_id, cb.banco_codigo, cb.banco_nome, cb.numero, cb.agencia
    FROM extrato_movimento em
    JOIN conta_bancaria cb ON cb.id = em.conta_bancaria_id
    WHERE em.empresa_id = $1 AND em.status = 'pendente'`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano, mes }, 'em');

  const movs = await pool.query(sql, params);
  let classificados = 0;
  let resultadoIa = { analisados: 0, sugeridos: 0, ignorados: 0, modelo: null };
  const porCompetencia = {};
  const client = await pool.connect();
  const sugeridosIa = [];
  const bancoPorMov = new Map();
  try {
    await client.query('BEGIN');
    for (const mov of movs.rows) {
      const bancoContaId = await contaBancoDoMovimento(empresaId, mov, client);
      bancoPorMov.set(mov.id, bancoContaId);
      const raw = await classificarMovimento(empresaId, mov, regras, bancoContaId, client, empresaCnpj);
      const cls = enriquecerClassificacao(mov, raw);
      if (!cls) continue;
      await client.query(
        `UPDATE extrato_movimento
         SET status = $1, conta_debito_id = $2, conta_credito_id = $3, motivo = $4, confianca = $5,
             descricao_simples = $6, classificacao_origem = 'regra_interna',
             classificacao_faixa = $7, classificacao_categoria = $8,
             documentacao_status = 'sem_documento'
         WHERE id = $9`,
        [
          cls.status || 'classificado',
          cls.contaDebitoId,
          cls.contaCreditoId,
          cortarDescricaoSimples(cls.motivo || null) || null,
          cls.confianca ?? null,
          cortarDescricaoSimples(cls.descricaoSimples || null) || null,
          faixaDaSugestao(cls.confianca),
          categoriaPorMovimento(mov, cls.regraNome),
          mov.id,
        ]
      );
      classificados += 1;
      if (cls.status === 'sugerido') sugeridosIa.push(mov);
      const comp = competenciaLabel(mov.data);
      if (comp) porCompetencia[comp] = (porCompetencia[comp] || 0) + 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  if (usarIa && sugeridosIa.length) {
    const clientIa = await pool.connect();
    try {
      await clientIa.query('BEGIN');
      resultadoIa = await classificarResidualIa(empresaId, sugeridosIa, bancoPorMov, clientIa, empresa);
      await clientIa.query('COMMIT');
    } catch {
      try { await clientIa.query('ROLLBACK'); } catch { /* ignore */ }
    } finally {
      clientIa.release();
    }
  }

  return { totalPendentes: movs.rowCount, classificados, porCompetencia, ia: resultadoIa };
}

/**
 * Igual ao classificarLote, mas incremental: comita em lotes pequenos para que a
 * tela veja cada movimento virar classificado/sugerido ao vivo, reporta progresso
 * via onProgress e pode ser interrompido a qualquer momento via deveCancelar.
 * Usado pelo job de classificação em segundo plano (planilha viva).
 */
/**
 * Classificação do extrato pelas regras do plano de contas.
 *
 * A IA **não roda aqui por padrão**. Antes ela era chamada no fim do
 * mesmo job: o contador importava o OFX e ficava preso numa barra parada em 96%
 * esperando 4 chamadas ao GPT-5 — sem timeout, com uma conexão do pool aberta
 * em transação o tempo todo. Agora a decisão de gastar com IA é humana e
 * explícita (`usarIa`), lote a lote. Sem a flag, o job é só regra: rápido,
 * determinístico e cancelável.
 */
async function classificarLoteIncremental(userId, empresaId, {
  ano, mes, onProgress, deveCancelar, usarIa = false,
} = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const empresaCnpj = String(empresa.cnpj || '').replace(/\D/g, '');
  const cancelado = () => (typeof deveCancelar === 'function' ? deveCancelar() : false);
  const reporta = (extra) => { if (typeof onProgress === 'function') onProgress(extra); };

  await planoContasService.sincronizarReferencialDoJson(empresaId);
  await planoContasService.atualizarRegrasPadraoExtrato(empresaId);
  await planoContasService.sincronizarSinteticasFaltantes(empresaId);
  await planoContasService.sincronizarTiposContasReferencial(empresaId);

  const regrasRows = await pool.query(
    `SELECT * FROM regra_classificacao_extrato
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY prioridade, id`,
    [empresaId]
  );
  const regras = regrasRows.rows;

  let sql = `
    SELECT em.*, cb.conta_plano_id AS banco_plano_id, cb.banco_codigo, cb.banco_nome, cb.numero, cb.agencia
    FROM extrato_movimento em
    JOIN conta_bancaria cb ON cb.id = em.conta_bancaria_id
    WHERE em.empresa_id = $1 AND em.status = 'pendente'`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano, mes }, 'em');
  sql += ' ORDER BY em.data, em.id';

  const movs = await pool.query(sql, params);
  const total = movs.rowCount;
  let classificados = 0;
  let sugeridosCount = 0;
  const porCompetencia = {};
  const sugeridosIa = [];
  const bancoPorMov = new Map();

  reporta({ fase: 'regras', total, feitos: 0, classificados: 0, sugeridos: 0 });

  const LOTE = 15;
  for (let i = 0; i < movs.rows.length; i += LOTE) {
    if (cancelado()) break;
    const fatia = movs.rows.slice(i, i + LOTE);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const mov of fatia) {
        const bancoContaId = await contaBancoDoMovimento(empresaId, mov, client);
        bancoPorMov.set(mov.id, bancoContaId);
        const raw = await classificarMovimento(empresaId, mov, regras, bancoContaId, client, empresaCnpj);
        const cls = enriquecerClassificacao(mov, raw);
        if (!cls) continue;
        await client.query(
          `UPDATE extrato_movimento
           SET status = $1, conta_debito_id = $2, conta_credito_id = $3, motivo = $4, confianca = $5,
               descricao_simples = $6, classificacao_origem = 'regra_interna',
               classificacao_faixa = $7, classificacao_categoria = $8,
               documentacao_status = 'sem_documento'
           WHERE id = $9`,
          [
            cls.status || 'classificado',
            cls.contaDebitoId,
            cls.contaCreditoId,
            cortarDescricaoSimples(cls.motivo || null) || null,
            cls.confianca ?? null,
            cortarDescricaoSimples(cls.descricaoSimples || null) || null,
            faixaDaSugestao(cls.confianca),
            categoriaPorMovimento(mov, cls.regraNome),
            mov.id,
          ]
        );
        classificados += 1;
        if (cls.status === 'sugerido') { sugeridosIa.push(mov); sugeridosCount += 1; }
        const comp = competenciaLabel(mov.data);
        if (comp) porCompetencia[comp] = (porCompetencia[comp] || 0) + 1;
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    reporta({
      fase: 'regras', total, feitos: Math.min(i + LOTE, total), classificados, sugeridos: sugeridosCount,
    });
  }

  let resultadoIa = { analisados: 0, sugeridos: 0, ignorados: 0, modelo: null };
  if (usarIa && sugeridosIa.length && !cancelado()) {
    reporta({ fase: 'ia', total, feitos: total, classificados, sugeridos: sugeridosCount });
    const clientIa = await pool.connect();
    try {
      await clientIa.query('BEGIN');
      resultadoIa = await classificarResidualIa(empresaId, sugeridosIa, bancoPorMov, clientIa, empresa, {
        deveCancelar: cancelado,
        onLote: ({ atual, totalLotes }) => reporta({
          fase: 'ia', total, feitos: total, classificados, sugeridos: sugeridosCount, iaLote: atual, iaLotes: totalLotes,
        }),
      });
      await clientIa.query('COMMIT');
    } catch {
      try { await clientIa.query('ROLLBACK'); } catch { /* ignore */ }
    } finally {
      clientIa.release();
    }
  }

  return {
    totalPendentes: total,
    classificados,
    sugeridos: sugeridosCount,
    cancelado: cancelado(),
    porCompetencia,
    ia: resultadoIa,
  };
}

async function gerarLancamentos(userId, empresaId, { ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `SELECT * FROM extrato_movimento
             WHERE empresa_id = $1 AND status = 'classificado' AND lancamento_id IS NULL
               AND incluir_valuation = true`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano, mes });

  const movs = await pool.query(sql, params);
  let gerados = 0;
  let ignorados = 0;
  let baixasTitulos = 0;
  const porCompetencia = {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const mov of movs.rows) {
      if (!mov.conta_debito_id || !mov.conta_credito_id) continue;
      const baixaConciliada = await lancamentoService.conciliarBaixaProvisoriaComExtrato(client, {
        userId,
        empresaId,
        movimento: mov,
        contaBancoId: mov.conta_credito_id,
      });
      if (baixaConciliada) {
        gerados += 1;
        const comp = competenciaLabel(mov.data);
        if (comp) porCompetencia[comp] = (porCompetencia[comp] || 0) + 1;
        continue;
      }
      if (await lancamentoService.existeOrigem(client, empresaId, 'extrato', mov.id)) {
        ignorados += 1;
        continue;
      }
      const match = await subledgerService.sugerirMatchOfx(empresaId, {
        ...mov,
        empresaId,
        documento: extrairDocumento(mov.descricao),
        contraparteNome: mov.descricao,
      });
      const titulo = match.status === 'exato' ? match.candidato?.titulo : null;
      const contaTitulo = Number(titulo?.conta_contabil_id);
      const contaDebitoId = titulo && contaTitulo && mov.tipo === 'D'
        ? contaTitulo
        : mov.conta_debito_id;
      const contaCreditoId = titulo && contaTitulo && mov.tipo === 'C'
        ? contaTitulo
        : mov.conta_credito_id;
      const lanc = await lancamentoService.criarDeExtrato(client, {
        empresaId,
        userId,
        movimento: mov,
        contaDebitoId,
        contaCreditoId,
        historico: mov.descricao,
        descricaoSimples: mov.descricao_simples,
      });
      await client.query(
        `UPDATE extrato_movimento
         SET status = $1, lancamento_id = $2, conta_debito_id = $3, conta_credito_id = $4,
             classificacao_faixa = 'no_razao',
             documentacao_status = $5
         WHERE id = $6`,
        [
          titulo ? 'conciliado' : 'lancado',
          lanc.id,
          contaDebitoId,
          contaCreditoId,
          titulo ? 'conciliado_nota' : 'sem_documento',
          mov.id,
        ]
      );
      if (titulo) {
        await subledgerService.aplicarBaixa(empresaId, titulo.id, {
          valor: Math.abs(Number(mov.valor)),
          dataBaixa: mov.data,
          extratoMovimentoId: mov.id,
          chaveIdempotencia: `ofx:${mov.id}`,
          contaBanco: mov.tipo === 'C' ? contaDebitoId : contaCreditoId,
          lancamentoId: lanc.id,
          client,
        });
        baixasTitulos += 1;
      }
      gerados += 1;
      const comp = competenciaLabel(mov.data);
      if (comp) porCompetencia[comp] = (porCompetencia[comp] || 0) + 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return {
    totalClassificados: movs.rowCount,
    lancamentosGerados: gerados,
    ignorados,
    baixasTitulos,
    porCompetencia,
  };
}

/** Preenche descrição leiga em movimentos/lançamentos antigos (sem reclassificar). */
async function sincronizarDescricaoSimples(empresaId, { ano } = {}) {
  let sql = `
    SELECT id, descricao, tipo FROM extrato_movimento
    WHERE empresa_id = $1 AND COALESCE(descricao_simples, '') = ''`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano });
  const movs = await pool.query(sql, params);
  for (const mov of movs.rows) {
    const ds = cortarDescricaoSimples(montarDescricaoSimples(mov));
      await pool.query(
      `UPDATE extrato_movimento SET descricao_simples = $1 WHERE id = $2`,
      [ds || null, mov.id]
    );
  }
  let sqlL = `
    UPDATE lancamento l SET descricao_simples = em.descricao_simples
    FROM extrato_movimento em
    WHERE l.empresa_id = $1 AND l.origem = 'extrato' AND l.origem_id = em.id
      AND COALESCE(l.descricao_simples, '') = ''
      AND em.descricao_simples IS NOT NULL`;
  const paramsL = [empresaId];
  if (ano) {
    paramsL.push(`${ano}-01-01`, `${ano}-12-31`);
    sqlL += ` AND l.data >= $2::date AND l.data <= $3::date`;
  }
  await pool.query(sqlL, paramsL);
}

/**
 * Compatibilidade do fluxo antigo: agora SOMENTE classifica.
 * Confirmar e postar no razão são decisões separadas e explícitas.
 */
async function processarPendentes(userId, empresaId, { ano } = {}) {
  await sincronizarDescricaoSimples(empresaId, { ano });
  const classif = await classificarLote(userId, empresaId, { ano });
  const sugestoes = await listarSugestoes(userId, empresaId, { ano });
  const totalSugeridos = sugestoes?.length || 0;
  const receitaSemNota = (sugestoes || [])
    .filter((s) => String(s.motivo || '').toLowerCase().includes('sem nota'))
    .reduce((acc, s) => acc + Math.abs(Number(s.valor) || 0), 0);

  const mensagem = totalSugeridos > 0
    ? `${totalSugeridos} movimento(s) pré-classificado(s). Revise e confirme; nenhum lançamento foi gerado.`
    : 'Classificação concluída; nenhum lançamento foi gerado.';

  return {
    classificados: classif.classificados,
    totalPendentes: classif.totalPendentes,
    totalSugeridos,
    receitaSemNota: round2(receitaSemNota),
    lancamentosGerados: 0,
    ignorados: 0,
    mensagem,
    porCompetencia: classif.porCompetencia,
    ia: classif.ia,
  };
}

/** Lista os lançamentos SUGERIDOS (duvidosos) aguardando confirmação do contador. */
async function listarSugestoes(userId, empresaId, { ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  let sql = `
    SELECT em.*, d.codigo AS deb_codigo, d.descricao AS deb_nome,
           c.codigo AS cred_codigo, c.descricao AS cred_nome
    FROM extrato_movimento em
    LEFT JOIN empresa_plano_conta d ON d.id = em.conta_debito_id
    LEFT JOIN empresa_plano_conta c ON c.id = em.conta_credito_id
    WHERE em.empresa_id = $1 AND em.status = 'sugerido'`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano, mes }, 'em');
  sql += ` ORDER BY em.data, em.id`;
  const r = await pool.query(sql, params);
  return r.rows.map((row) => ({
    ...shapeMovimento(row),
    sugestao: {
      debito: row.deb_codigo ? `${row.deb_codigo} ${row.deb_nome}` : null,
      credito: row.cred_codigo ? `${row.cred_codigo} ${row.cred_nome}` : null,
      modeloIa: row.ia_modelo || null,
      justificativaIa: row.ia_justificativa || null,
      duvidaIa: row.ia_duvida || null,
    },
  }));
}

async function validarContaAnalitica(client, empresaId, contaId) {
  const id = Number(contaId);
  if (!id) throw new Error('Selecione uma conta contábil válida.');
  const r = await client.query(
    `SELECT id FROM empresa_plano_conta
     WHERE empresa_id = $1 AND id = $2 AND ativo = true AND analitica = true`,
    [empresaId, id]
  );
  if (!r.rowCount) throw new Error('A conta escolhida não é analítica, ativa ou não pertence à empresa.');
  return id;
}

async function carregarMovimentosParaEdicao(client, empresaId, movimentoIds) {
  const ids = [...new Set((movimentoIds || []).map(Number).filter(Boolean))];
  if (!ids.length) throw new Error('Selecione ao menos um movimento.');
  if (ids.length > 5000) throw new Error('Selecione no máximo 5.000 movimentos por lote.');
  const r = await client.query(
    `SELECT em.*, cb.conta_plano_id AS banco_conta_id
     FROM extrato_movimento em
     JOIN conta_bancaria cb ON cb.id = em.conta_bancaria_id
     WHERE em.empresa_id = $1 AND em.id = ANY($2::int[])
       AND em.status IN ('pendente', 'sugerido', 'classificado')
       AND em.lancamento_id IS NULL
     FOR UPDATE`,
    [empresaId, ids]
  );
  if (r.rowCount !== ids.length) {
    throw new Error('Um ou mais movimentos não existem, já foram lançados ou não pertencem à empresa.');
  }
  return r.rows;
}

function ladosComConta(mov, contaClassificacaoId, override = {}) {
  const banco = Number(mov.banco_conta_id);
  if (!banco) throw new Error('O movimento não possui conta bancária vinculada ao plano.');
  if (mov.tipo === 'C') {
    return {
      debito: Number(override.contaDebitoId || banco),
      credito: Number(override.contaCreditoId || contaClassificacaoId || mov.conta_credito_id),
      banco,
    };
  }
  return {
    debito: Number(override.contaDebitoId || contaClassificacaoId || mov.conta_debito_id),
    credito: Number(override.contaCreditoId || banco),
    banco,
  };
}

async function aplicarSelecionados(userId, empresaId, {
  movimentoIds, contaClassificacaoId, confirmar = false,
} = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const contaId = await validarContaAnalitica(client, empresaId, contaClassificacaoId);
    const movs = await carregarMovimentosParaEdicao(client, empresaId, movimentoIds);
    for (const mov of movs) {
      const lados = ladosComConta(mov, contaId);
      if (mov.tipo === 'C' && lados.debito !== lados.banco) throw new Error('Entrada deve debitar o banco.');
      if (mov.tipo === 'D' && lados.credito !== lados.banco) throw new Error('Saída deve creditar o banco.');
      await client.query(
        `UPDATE extrato_movimento
         SET conta_debito_id = $1, conta_credito_id = $2,
             status = $3, confianca = $4,
             classificacao_origem = 'manual_lote', classificacao_faixa = $5,
             classificacao_categoria = COALESCE(classificacao_categoria, $6),
             confirmado_em = CASE WHEN $7::boolean THEN NOW() ELSE confirmado_em END,
             confirmado_por = CASE WHEN $7::boolean THEN $8 ELSE confirmado_por END
         WHERE id = $9`,
        [
          lados.debito, lados.credito, confirmar ? 'classificado' : 'sugerido',
          confirmar ? 100 : 90, confirmar ? 'confirmado' : 'pre_classificado',
          mov.tipo === 'C' ? 'entrada_bancaria' : 'saida_bancaria',
          confirmar, userId, mov.id,
        ]
      );
    }
    await client.query('COMMIT');
    return { aplicados: movs.length, confirmados: confirmar ? movs.length : 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function confirmarSelecionados(userId, empresaId, { movimentoIds, overrides = {} } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const movs = await carregarMovimentosParaEdicao(client, empresaId, movimentoIds);
    for (const mov of movs) {
      const ed = overrides[String(mov.id)] || overrides[mov.id] || {};
      const lados = ladosComConta(mov, null, ed);
      await validarContaAnalitica(client, empresaId, lados.debito);
      await validarContaAnalitica(client, empresaId, lados.credito);
      if (mov.tipo === 'C' && lados.debito !== lados.banco) throw new Error('Entrada deve debitar o banco.');
      if (mov.tipo === 'D' && lados.credito !== lados.banco) throw new Error('Saída deve creditar o banco.');
      await client.query(
        `UPDATE extrato_movimento
         SET conta_debito_id = $1, conta_credito_id = $2, status = 'classificado',
             confianca = 100, classificacao_origem = 'confirmacao_humana',
             classificacao_faixa = 'confirmado', confirmado_em = NOW(), confirmado_por = $3
         WHERE id = $4`,
        [lados.debito, lados.credito, userId, mov.id]
      );
    }
    await client.query('COMMIT');
    return { confirmados: movs.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function definirValuationSelecionados(userId, empresaId, { movimentoIds, incluirValuation } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const ids = [...new Set((movimentoIds || []).map(Number).filter(Boolean))];
  if (!ids.length) throw new Error('Selecione ao menos um movimento.');
  const r = await pool.query(
    `UPDATE extrato_movimento SET incluir_valuation = $1
     WHERE empresa_id = $2 AND id = ANY($3::int[]) AND lancamento_id IS NULL
     RETURNING id`,
    [incluirValuation !== false, empresaId, ids]
  );
  return { atualizados: r.rowCount, incluirValuation: incluirValuation !== false };
}

/** Confirma pendente ou sugerido; confirmar nunca posta no razão. */
async function confirmarMovimento(userId, empresaId, movimentoId, payload = {}) {
  return confirmarSelecionados(userId, empresaId, {
    movimentoIds: [movimentoId], overrides: { [movimentoId]: payload },
  });
}

/** Aprova todos os sugeridos válidos do período, sem gerar lançamentos. */
async function confirmarTodos(userId, empresaId, { ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  let sql = `SELECT id FROM extrato_movimento
             WHERE empresa_id = $1 AND status = 'sugerido'
               AND conta_debito_id IS NOT NULL AND conta_credito_id IS NOT NULL
               AND lancamento_id IS NULL`;
  const params = [empresaId];
  sql = aplicarFiltroData(sql, params, { ano, mes });
  const r = await pool.query(sql, params);
  if (!r.rowCount) return { confirmados: 0 };
  return confirmarSelecionados(userId, empresaId, { movimentoIds: r.rows.map((row) => row.id) });
}

/**
 * Remove só o OFX (movimentos do extrato) e os lançamentos gerados a partir dele.
 * Não mexe em faturamento, impostos, folha, títulos fiscais nem plano de contas.
 * Baixas de título ligadas ao OFX são revertidas (saldo volta a aberto/parcial).
 */
async function limparExtratoOfx(userId, empresaId, { escopo = 'ano', ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (!['mes', 'ano', 'todos'].includes(escopo)) throw new Error('Escopo de limpeza do OFX inválido.');

  let filtro = 'empresa_id = $1';
  const params = [empresaId];
  if (escopo === 'mes') {
    const anoN = Number(ano);
    const mesN = Number(mes);
    if (!Number.isInteger(anoN) || anoN < 1990 || anoN > 2200) throw new Error('Ano inválido.');
    if (!Number.isInteger(mesN) || mesN < 1 || mesN > 12) throw new Error('Mês inválido.');
    const pad = (n) => String(n).padStart(2, '0');
    const ini = `${anoN}-${pad(mesN)}-01`;
    params.push(ini);
    filtro += ` AND data >= $2::date AND data < ($2::date + INTERVAL '1 month')`;
  } else if (escopo === 'ano') {
    const anoN = Number(ano);
    if (!Number.isInteger(anoN) || anoN < 1990 || anoN > 2200) throw new Error('Ano inválido.');
    params.push(`${anoN}-01-01`, `${anoN}-12-31`);
    filtro += ' AND data >= $2::date AND data <= $3::date';
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const movs = await client.query(
      `SELECT id, lancamento_id FROM extrato_movimento WHERE ${filtro}`,
      params
    );
    const movIds = movs.rows.map((r) => Number(r.id)).filter(Boolean);
    const lancIds = [
      ...new Set(
        movs.rows
          .map((r) => Number(r.lancamento_id))
          .filter((id) => Number.isInteger(id) && id > 0)
      ),
    ];

    if (movIds.length) {
      // Reverte saldo dos títulos baixados via OFX antes de apagar as baixas.
      await client.query(
        `UPDATE contabil_titulo t
         SET valor_aberto = LEAST(t.valor_original, t.valor_aberto + b.valor_movimentado),
             status = CASE
               WHEN LEAST(t.valor_original, t.valor_aberto + b.valor_movimentado) >= t.valor_original - 0.009
                 THEN CASE WHEN t.status = 'vencido' THEN 'vencido' ELSE 'aberto' END
               ELSE 'parcial'
             END,
             atualizado_em = NOW()
         FROM contabil_titulo_baixa b
         WHERE b.titulo_id = t.id
           AND b.empresa_id = t.empresa_id
           AND b.status = 'efetivada'
           AND b.extrato_movimento_id = ANY($1::int[])`,
        [movIds]
      );
      await client.query(
        `DELETE FROM contabil_titulo_baixa
         WHERE empresa_id = $1 AND extrato_movimento_id = ANY($2::int[])`,
        [empresaId, movIds]
      );

      const lancPorOrigem = await client.query(
        `SELECT id FROM lancamento
         WHERE empresa_id = $1 AND origem = 'extrato' AND origem_id = ANY($2::text[])`,
        [empresaId, movIds.map(String)]
      );
      for (const row of lancPorOrigem.rows) {
        const id = Number(row.id);
        if (Number.isInteger(id) && id > 0 && !lancIds.includes(id)) lancIds.push(id);
      }
    }

    if (lancIds.length) {
      await client.query(
        `DELETE FROM contabil_evento WHERE lancamento_id = ANY($1::int[])`,
        [lancIds]
      );
      await client.query(
        `DELETE FROM lancamento_partida WHERE lancamento_id = ANY($1::int[])`,
        [lancIds]
      );
      await client.query(
        `UPDATE extrato_movimento SET lancamento_id = NULL
         WHERE empresa_id = $1 AND lancamento_id = ANY($2::int[])`,
        [empresaId, lancIds]
      );
      await client.query(
        `DELETE FROM lancamento WHERE empresa_id = $1 AND id = ANY($2::int[])`,
        [empresaId, lancIds]
      );
    }

    const del = await client.query(
      `DELETE FROM extrato_movimento WHERE ${filtro}`,
      params
    );

    await client.query('COMMIT');

    const rotulo = escopo === 'mes'
      ? `${String(mes).padStart(2, '0')}/${ano}`
      : escopo === 'ano' ? String(ano) : 'todos os períodos';
    return {
      ok: true,
      escopo,
      ano: escopo === 'todos' ? null : Number(ano),
      mes: escopo === 'mes' ? Number(mes) : null,
      movimentosRemovidos: del.rowCount,
      lancamentosRemovidos: lancIds.length,
      mensagem: `OFX removido (${rotulo}): ${del.rowCount} movimento(s)`
        + (lancIds.length ? ` e ${lancIds.length} lançamento(s) do extrato.` : '.'),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  importarArquivo,
  importarOfx,
  resumoExtrato,
  listarMovimentos,
  listarSugestoes,
  confirmarMovimento,
  confirmarTodos,
  aplicarSelecionados,
  confirmarSelecionados,
  definirValuationSelecionados,
  classificarLote,
  classificarLoteIncremental,
  gerarLancamentos,
  processarPendentes,
  limparExtratoOfx,
  shapeMovimento,
};
