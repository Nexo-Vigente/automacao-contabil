/**
 * Origem de um lançamento — o "abre e mostra de onde veio".
 *
 * Junta num só payload tudo que explica a linha do razão: o documento fiscal
 * (ou o movimento de extrato) que a originou, as partidas, o lote/versão do
 * diário imutável (#894), a trilha de eventos e os títulos AR/AP vinculados.
 *
 * Read-only: nenhuma escrita, nenhum recálculo. Serve para o contador auditar
 * o que o motor fez sem abrir o banco.
 */
const { pool } = require('../../config/database');
const { decryptSensitiveFields, pareceCifrado } = require('../../utils/encryptFields');
const { assertEmpresa } = require('./contabilidade.helpers');
const { dataIso } = require('./data-contabil');
const { notaDoBanco } = require('./integracao/integracao.helpers');

/** Origens cujo `origem_id` aponta para `empresa_faturamento_notas`. */
const ORIGENS_NOTA = Object.freeze([
  'faturamento',
  'notas_entrada',
  'nota_mercadoria',
  'nfe',
  'nfse',
]);

const ORIGEM_ROTULO = Object.freeze({
  faturamento: 'Nota emitida (faturamento)',
  notas_entrada: 'Nota tomada (entrada)',
  nota_mercadoria: 'Nota de mercadoria',
  nfe: 'NF-e',
  nfse: 'NFS-e',
  extrato: 'Movimento de extrato (OFX)',
  prolabore: 'Pró-labore',
  inss_patronal_esocial: 'INSS patronal CI — S-5011 aceito',
  prolabore_estimado: 'Pró-labore estimado',
  prolabore_configurado: 'Pró-labore de Configurações',
  das_estimado: 'DAS estimado',
  das_guia_manual: 'DAS — guia enviada manualmente',
  pgdas: 'PGDAS',
  baixa_lancamento: 'Pagamento registrado',
  honorarios_contabeis: 'Honorários contábeis',
  cmv_estoque: 'CMV / estoque',
  depreciacao_imobilizado: 'Depreciação',
  saldo_abertura: 'Saldo de abertura',
  encerramento_anual: 'Encerramento anual',
  reversao_encerramento_anual: 'Reversão do encerramento',
  manual: 'Lançamento manual',
});

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function texto(valor) {
  const s = valor == null ? '' : String(valor).trim();
  return s || null;
}

/**
 * `users.name` fica cifrado no banco. A procedência contábil é uma resposta de
 * leitura e precisa aplicar o mesmo contrato de decifragem do serviço de auth.
 * Se a chave do ambiente estiver indisponível, jamais devolver o blob AES para
 * a interface: o lançamento continua identificável como manual sem expor o
 * valor técnico.
 */
function nomeUsuarioLegivel(nomeCifrado) {
  const bruto = texto(nomeCifrado);
  if (!bruto) return null;
  const decifrado = texto(decryptSensitiveFields('users', { name: bruto }).name);
  return decifrado && !pareceCifrado(decifrado) ? decifrado : null;
}

function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

/** Item de NF-e/NFC-e/SAT como o parser gravou, em nomes estáveis para a tela. */
function shapeItem(item, indice) {
  return {
    sequencia: numero(item.nItem ?? item.sequencia) ?? indice + 1,
    codigo: texto(item.cProd ?? item.codigo),
    descricao: texto(item.xProd ?? item.descricao),
    ncm: texto(item.ncm),
    cfop: texto(item.cfop),
    unidade: texto(item.uCom ?? item.unidade),
    quantidade: numero(item.qCom ?? item.quantidade),
    valorUnitario: numero(item.vUnCom ?? item.valorUnitario),
    valorTotal: numero(item.valor ?? item.vProd ?? item.valorTotal),
  };
}

/**
 * A contraparte real do documento. Em nota tomada o `tomador_*` é a própria
 * empresa — quem vendeu está no `dados_parseados` (`razaoPrestador`).
 */
function contrapartes(nota, dados) {
  const emitida = String(nota.sentido || '').toLowerCase() === 'emitida';
  const prestador = {
    nome: texto(dados.razaoPrestador ?? dados.emitenteNome),
    documento: texto(dados.cnpjPrestador ?? dados.emitenteCnpj),
    papel: 'Emitente / prestador',
  };
  const tomador = {
    nome: texto(nota.tomador_nome),
    documento: texto(nota.tomador_doc),
    papel: 'Destinatário / tomador',
  };
  return {
    prestador,
    tomador,
    // Quem é "o outro lado" para efeito contábil.
    contraparte: emitida ? tomador : prestador,
  };
}

/* ============================================================
   Quem é a contraparte quando o XML não diz (#NFC-e sem xNome)
   ============================================================ */

/** Rótulo usado quando existe documento mas nenhum nome conhecido. */
const ROTULO_CONSUMIDOR_FINAL = 'Consumidor final';

/**
 * SQL do índice de nomes. Fica em constante para o gate de teste conseguir
 * provar que o filtro por `empresa_id` não sumiu numa refatoração.
 *
 * Só documento e nome — nada de `dados_parseados`, que é o campo caro.
 */
const SQL_NOMES_POR_DOCUMENTO = `
  SELECT id, data_emissao, tomador_doc, tomador_nome
    FROM empresa_faturamento_notas
   WHERE empresa_id = $1
     AND tomador_nome IS NOT NULL AND tomador_nome <> ''
     AND regexp_replace(COALESCE(tomador_doc, ''), '\\D', '', 'g') = ANY($2::text[])
`;

/**
 * Índice `documento (só dígitos) → nome`, a partir de linhas JÁ DECIFRADAS.
 *
 * **Desempate:** vence o nome da nota mais recente — `data_emissao` desc e,
 * empatando, `id` desc. O mesmo documento pode aparecer com mais de uma grafia;
 * sem regra fixa o mesmo CPF trocaria de
 * nome entre uma consulta e outra e o relatório deixaria de ser reproduzível.
 *
 * Pura de propósito: a regra de desempate é regra de negócio e precisa ser
 * testável sem banco.
 *
 * @param {Array<{id:any, dataEmissao:any, documento:any, nome:any}>} linhas
 * @returns {Map<string, string>}
 */
function construirIndiceNomes(linhas) {
  const melhor = new Map();
  for (const linha of linhas || []) {
    const doc = somenteDigitos(linha?.documento);
    const nome = texto(linha?.nome);
    if (!doc || !nome) continue;
    // Data como texto ISO já ordena cronologicamente; ausente perde de qualquer data.
    const candidato = {
      nome,
      data: String(linha.dataEmissao || ''),
      id: Number(linha.id) || 0,
    };
    const atual = melhor.get(doc);
    const vence = !atual
      || candidato.data > atual.data
      || (candidato.data === atual.data && candidato.id > atual.id);
    if (vence) melhor.set(doc, candidato);
  }
  return new Map([...melhor].map(([doc, v]) => [doc, v.nome]));
}

/**
 * Nomes conhecidos para um conjunto de documentos, **dentro da empresa**.
 *
 * Escopo empresa é decisão de privacidade, não de performance: o banco é um só
 * por tenant e o mesmo CPF pode ser cliente de duas empresas do escritório.
 * Cruzar empresas misturaria nomes de clientes de empresas diferentes — não vale
 * expor o cliente da empresa A no relatório da empresa B.
 *
 * Sem cache entre requisições de propósito: `pool` é um proxy resolvido por
 * AsyncLocalStorage, então um Map de módulo vazaria nome de um tenant para
 * outro. O cache é o próprio escopo da chamada — uma consulta por lote.
 *
 * @param {number} empresaId
 * @param {Array<any>} documentos
 * @param {{query:Function}} [client] Só para teste — em produção é o pool do tenant.
 * @returns {Promise<Map<string, string>>}
 */
async function nomesPorDocumento(empresaId, documentos, client) {
  const alvo = [...new Set((documentos || []).map(somenteDigitos).filter(Boolean))];
  if (!alvo.length) return new Map();
  const db = client || pool;
  const r = await db.query(SQL_NOMES_POR_DOCUMENTO, [empresaId, alvo]);
  return construirIndiceNomes((r.rows || []).map((raw) => {
    // `tomador_nome` é CIFRADO — SELECT cru devolve o blob; só `notaDoBanco` lê.
    const nota = notaDoBanco(raw);
    return {
      id: nota.id,
      dataEmissao: nota.data_emissao,
      documento: nota.tomador_doc,
      nome: nota.tomador_nome,
    };
  }));
}

/**
 * Nome exibível de uma parte da nota, com a procedência do nome marcada.
 *
 * Três casos, nessa ordem:
 *  1. a própria nota trouxe o nome  → `nomeInferido: false`
 *  2. o nome veio de outra nota da mesma empresa, pelo documento → `nomeInferido: true`
 *  3. nada em lugar nenhum: sendo tomador de nota emitida com documento, é
 *     venda de balcão — o XML de consumidor final não traz `xNome`, só o CPF.
 *     Aí `Consumidor final` é o fato, não um chute → `nomeGenerico: true`.
 *
 * Fora desses casos devolve `nome: null` e quem chama aplica o rótulo da origem.
 *
 * @param {{nome:any, documento:any}} parte
 * @param {Map<string,string>} indice
 * @param {{consumidorFinal?:boolean}} [opcoes] `consumidorFinal` = a parte é o
 *   tomador de uma nota emitida.
 * @returns {{nome:string|null, nomeInferido:boolean, nomeGenerico:boolean}}
 */
function resolverNomeContraparte(parte, indice, opcoes = {}) {
  const proprio = texto(parte?.nome);
  if (proprio) return { nome: proprio, nomeInferido: false, nomeGenerico: false };

  const doc = somenteDigitos(parte?.documento);
  const doIndice = doc && indice ? texto(indice.get(doc)) : null;
  if (doIndice) return { nome: doIndice, nomeInferido: true, nomeGenerico: false };

  if (doc && opcoes.consumidorFinal) {
    return { nome: ROTULO_CONSUMIDOR_FINAL, nomeInferido: false, nomeGenerico: true };
  }
  return { nome: null, nomeInferido: false, nomeGenerico: false };
}

async function buscarNota(empresaId, origemId) {
  const id = Number(origemId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const r = await pool.query(
    `SELECT * FROM empresa_faturamento_notas WHERE id = $1 AND empresa_id = $2`,
    [id, empresaId]
  );
  if (!r.rows[0]) return null;

  const nota = notaDoBanco(r.rows[0]);
  const dados = nota.dados_parseados || {};
  const itens = Array.isArray(dados.itens) ? dados.itens : [];
  const { prestador, tomador, contraparte } = contrapartes(nota, dados);

  // A tela de detalhe tem de mostrar o mesmo nome da lista — senão o contador
  // clica em "JOÃO DA SILVA" e abre um documento sem nome nenhum.
  const emitida = String(nota.sentido || '').toLowerCase() === 'emitida';
  const indice = await nomesPorDocumento(empresaId, [prestador.documento, tomador.documento]);
  Object.assign(prestador, resolverNomeContraparte(prestador, indice));
  Object.assign(tomador, resolverNomeContraparte(tomador, indice, { consumidorFinal: emitida }));

  return {
    id: nota.id,
    sentido: texto(nota.sentido),
    situacao: texto(nota.situacao) || 'ativa',
    numero: texto(nota.numero_nfse),
    chaveAcesso: texto(nota.chave_acesso),
    origemArquivo: texto(nota.origem),
    layout: texto(dados.layoutDetectado),
    modelo: texto(dados.modelo),
    serie: texto(dados.serie),
    naturezaOperacao: texto(dados.naturezaOperacao),
    dataEmissao: dataIso(nota.data_emissao),
    competencia: texto(nota.competencia),
    codigoServico: texto(nota.codigo_servico),
    descricaoServico: texto(nota.descricao_servico),
    apenasContabil: nota.apenas_contabil === true,
    motivoFiscal: texto(nota.motivo_fiscal),
    prestador,
    tomador,
    contraparte,
    valores: {
      servico: numero(nota.valor_servico),
      receita: numero(nota.valor_receita),
      iss: numero(nota.valor_iss),
      liquido: numero(nota.valor_liquido),
      aliquotaIss: numero(nota.aliquota_iss),
      produtos: numero(dados.vProd),
      desconto: numero(dados.vDesc),
      frete: numero(dados.vFrete),
      icms: numero(dados.vICMS),
      ipi: numero(dados.vIPI),
      total: numero(dados.vNF),
    },
    cfops: [...new Set(itens.map((i) => texto(i.cfop)).filter(Boolean))],
    totalItens: itens.length,
    itens: itens.map(shapeItem),
    temXml: Boolean(nota.xml_conteudo),
  };
}

async function buscarMovimentoExtrato(empresaId, origemId) {
  const id = Number(origemId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const r = await pool.query(
    `SELECT * FROM extrato_movimento WHERE id = $1 AND empresa_id = $2`,
    [id, empresaId]
  );
  const m = r.rows[0];
  if (!m) return null;
  return {
    id: m.id,
    data: dataIso(m.data),
    descricao: texto(m.descricao),
    tipo: texto(m.tipo),
    valor: numero(m.valor),
    descricaoSimples: texto(m.descricao_simples),
    status: texto(m.status),
    arquivoOrigem: texto(m.arquivo_origem),
    idExterno: texto(m.id_externo),
    motivo: texto(m.motivo),
  };
}

async function buscarLote(empresaId, loteId) {
  if (!loteId) return null;
  const r = await pool.query(
    `SELECT id, codigo, tipo, descricao, status, hash_conteudo, postado_em, criado_em
     FROM contabil_lote WHERE id = $1 AND empresa_id = $2`,
    [loteId, empresaId]
  );
  const l = r.rows[0];
  if (!l) return null;
  return {
    id: l.id,
    codigo: l.codigo,
    tipo: l.tipo,
    descricao: texto(l.descricao),
    status: l.status,
    hash: texto(l.hash_conteudo),
    postadoEm: l.postado_em,
    criadoEm: l.criado_em,
  };
}

async function buscarEventos(empresaId, lancamentoId, loteId) {
  const r = await pool.query(
    `SELECT e.sequencia, e.tipo, e.descricao, e.ocorrido_em, e.hash_evento,
            u.name AS usuario
     FROM contabil_evento e
     LEFT JOIN users u ON u.id = e.usuario_id
     WHERE e.empresa_id = $1
       AND (e.lancamento_id = $2 OR ($3::bigint IS NOT NULL AND e.lote_id = $3))
     ORDER BY e.ocorrido_em, e.sequencia`,
    [empresaId, lancamentoId, loteId || null]
  );
  return r.rows.map((e) => ({
    sequencia: e.sequencia,
    tipo: e.tipo,
    descricao: texto(e.descricao),
    ocorridoEm: e.ocorrido_em,
    hash: texto(e.hash_evento),
    usuario: texto(e.usuario),
  }));
}

async function buscarTitulos(empresaId, lancamentoId, origem, origemId) {
  const r = await pool.query(
    `SELECT * FROM contabil_titulo
     WHERE empresa_id = $1
       AND (lancamento_id = $2 OR (origem = $3 AND origem_id = $4))
     ORDER BY vencimento, id`,
    [empresaId, lancamentoId, origem || 'manual', origemId == null ? null : String(origemId)]
  );
  if (!r.rows.length) return [];

  const ids = r.rows.map((t) => t.id);
  const baixas = await pool.query(
    `SELECT titulo_id, valor_movimentado, data_baixa, chave_idempotencia, extrato_movimento_id
     FROM contabil_titulo_baixa
     WHERE empresa_id = $1 AND titulo_id = ANY($2::bigint[])
     ORDER BY data_baixa, id`,
    [empresaId, ids]
  );
  const porTitulo = new Map();
  for (const b of baixas.rows) {
    const lista = porTitulo.get(b.titulo_id) || [];
    lista.push({
      valor: numero(b.valor_movimentado),
      data: dataIso(b.data_baixa),
      chave: texto(b.chave_idempotencia),
      extratoMovimentoId: b.extrato_movimento_id,
    });
    porTitulo.set(b.titulo_id, lista);
  }

  return r.rows.map((t) => ({
    id: t.id,
    tipo: t.tipo,
    numero: t.numero,
    parcela: t.parcela,
    contraparteNome: texto(t.contraparte_nome),
    contraparteDocumento: texto(t.contraparte_documento),
    emissao: dataIso(t.emissao),
    vencimento: dataIso(t.vencimento),
    valorOriginal: numero(t.valor_original),
    valorAberto: numero(t.valor_aberto),
    status: t.status,
    baixas: porTitulo.get(t.id) || [],
  }));
}

/**
 * Sinais que o contador precisa ver sem precisar comparar campo a campo.
 * Não bloqueiam nada — são leitura crítica do que o motor gravou.
 */
function montarAvisos({ empresa, nota, partidas, lancamento }) {
  const avisos = [];
  const cnpjEmpresa = somenteDigitos(empresa?.cnpj);

  if (nota) {
    const docContraparte = somenteDigitos(nota.contraparte?.documento);
    if (cnpjEmpresa && docContraparte && cnpjEmpresa === docContraparte) {
      avisos.push({
        nivel: 'alerta',
        texto: 'A contraparte do documento é o CNPJ da própria empresa — confira de qual lado da nota o nome foi lido.',
      });
    }
    const nomeHistorico = String(lancamento.historico || '').toLowerCase();
    const nomeReal = String(nota.contraparte?.nome || '').toLowerCase();
    const nomeProprio = String(nota.tomador?.nome || '').toLowerCase();
    if (
      nota.sentido === 'tomada'
      && nomeProprio
      && nomeHistorico.includes(nomeProprio.slice(0, 18))
      && nomeReal
      && !nomeHistorico.includes(nomeReal.slice(0, 12))
    ) {
      avisos.push({
        nivel: 'alerta',
        texto: `O histórico traz o destinatário, não o fornecedor. Quem emitiu foi ${nota.contraparte.nome}.`,
      });
    }
    if (nota.situacao && nota.situacao !== 'ativa') {
      avisos.push({ nivel: 'alerta', texto: `Documento com situação "${nota.situacao}".` });
    }
    if (nota.totalItens === 0) {
      avisos.push({ nivel: 'info', texto: 'O XML não trouxe itens — estoque/CMV não conseguem usar este documento.' });
    }
    const valorNota = nota.valores.receita ?? nota.valores.servico;
    const valorLanc = numero(lancamento.valor);
    if (valorNota != null && valorLanc != null && Math.abs(Math.abs(valorNota) - valorLanc) > 0.01) {
      avisos.push({
        nivel: 'info',
        texto: 'O valor lançado difere do valor do documento — esperado quando o lançamento cobre só parte da nota.',
      });
    }
  }

  const somaD = partidas.reduce((acc, p) => acc + Number(p.debito || 0), 0);
  const somaC = partidas.reduce((acc, p) => acc + Number(p.credito || 0), 0);
  if (Math.abs(somaD - somaC) > 0.01) {
    avisos.push({ nivel: 'erro', texto: `Partida desbalanceada: débito ${somaD.toFixed(2)} × crédito ${somaC.toFixed(2)}.` });
  }

  return avisos;
}

/**
 * Baixa vinculada à provisão. A provisão continua imutável; este resumo deixa
 * explícito no mesmo detalhe quando e contra qual conta financeira ela foi
 * liquidada, inclusive quando o banco ainda está pendente de conciliação.
 */
async function buscarBaixaVinculada(empresaId, lancamentoId) {
  const baixaResult = await pool.query(
    `SELECT b.*, em.id AS extrato_movimento_id
     FROM lancamento b
     LEFT JOIN extrato_movimento em
       ON em.empresa_id = b.empresa_id AND em.lancamento_id = b.id
     WHERE b.empresa_id = $1
       AND b.origem = 'baixa_lancamento'
       AND b.origem_id::text = $2::text
       AND b.status <> 'estornado'
     ORDER BY b.id DESC
     LIMIT 1`,
    [empresaId, lancamentoId]
  );
  const baixa = baixaResult.rows[0];
  if (!baixa) return null;

  const partidasResult = await pool.query(
    `SELECT lp.debito, lp.credito, epc.codigo, epc.descricao, epc.tipo, epc.slug
     FROM lancamento_partida lp
     JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
     WHERE lp.lancamento_id = $1
     ORDER BY lp.debito DESC, lp.id`,
    [baixa.id]
  );
  const partidas = partidasResult.rows.map((p) => ({
    contaCodigo: p.codigo,
    contaDescricao: p.descricao,
    contaTipo: p.tipo,
    contaSlug: p.slug,
    debito: Number(p.debito || 0),
    credito: Number(p.credito || 0),
  }));
  const contaFinanceira = partidas.find((p) => p.credito > 0) || null;
  const bancoNaoInformado = contaFinanceira?.contaSlug === 'banco:nao-informado';

  return {
    id: Number(baixa.id),
    data: dataIso(baixa.data),
    competencia: texto(baixa.competencia),
    historico: texto(baixa.historico),
    documento: texto(baixa.documento),
    status: texto(baixa.status) || 'postado',
    valor: partidas.reduce((acc, p) => acc + Number(p.debito || 0), 0),
    partidas,
    contaFinanceira: contaFinanceira ? {
      codigo: contaFinanceira.contaCodigo,
      descricao: contaFinanceira.contaDescricao,
    } : null,
    conciliacao: bancoNaoInformado
      ? 'pendente'
      : (baixa.extrato_movimento_id ? 'conciliado' : 'banco_informado'),
  };
}

/**
 * Payload completo de auditoria de um lançamento.
 * @returns {Promise<object|null>} `null` se a empresa não for do usuário ou o
 * lançamento não existir naquela empresa.
 */
async function detalhar(userId, empresaId, lancamentoId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const id = Number(lancamentoId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const r = await pool.query(
    `SELECT l.*, u.name AS criado_por_nome
     FROM lancamento l
     LEFT JOIN users u ON u.id = l.criado_por
     WHERE l.id = $1 AND l.empresa_id = $2`,
    [id, empresaId]
  );
  const row = r.rows[0];
  if (!row) return null;

  const partidasResult = await pool.query(
    `SELECT lp.debito, lp.credito, epc.codigo, epc.descricao, epc.tipo
     FROM lancamento_partida lp
     JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
     WHERE lp.lancamento_id = $1
     ORDER BY lp.debito DESC, lp.id`,
    [id]
  );
  const partidas = partidasResult.rows.map((p) => ({
    contaCodigo: p.codigo,
    contaDescricao: p.descricao,
    contaTipo: p.tipo,
    debito: Number(p.debito || 0),
    credito: Number(p.credito || 0),
  }));

  const origem = texto(row.origem) || 'manual';
  const lancamento = {
    id: row.id,
    data: dataIso(row.data),
    competencia: texto(row.competencia),
    historico: texto(row.historico),
    descricaoSimples: texto(row.descricao_simples),
    documento: texto(row.documento),
    origem,
    origemRotulo: ORIGEM_ROTULO[origem] || origem,
    origemId: row.origem_id,
    status: texto(row.status) || 'postado',
    versao: row.versao ?? null,
    loteId: row.lote_id ?? null,
    criadoEm: row.criado_em,
    criadoPor: texto(row.criado_por_nome),
    valor: partidas.reduce((acc, p) => acc + Number(p.debito || 0), 0),
  };

  const nota = ORIGENS_NOTA.includes(origem)
    ? await buscarNota(empresaId, row.origem_id)
    : null;
  const extrato = origem === 'extrato'
    ? await buscarMovimentoExtrato(empresaId, row.origem_id)
    : null;
  const [lote, eventos, titulos, baixa] = await Promise.all([
    buscarLote(empresaId, row.lote_id),
    buscarEventos(empresaId, id, row.lote_id),
    buscarTitulos(empresaId, id, origem, row.origem_id),
    origem === 'baixa_lancamento' ? null : buscarBaixaVinculada(empresaId, id),
  ]);

  return {
    lancamento,
    partidas,
    nota,
    extrato,
    lote,
    eventos,
    titulos,
    baixa,
    avisos: montarAvisos({ empresa, nota, partidas, lancamento }),
  };
}

/* ============================================================
   Procedência da LISTA — a faixa sob cada lançamento (#898)
   ============================================================ */

/**
 * Módulo contábil de cada origem. Vira o chip de filtro da listagem.
 * "Entradas" e "Faturamento" são módulos de documento; entrada/saída de
 * dinheiro é outra coisa e continua na legenda de banco.
 */
const MODULO_POR_ORIGEM = Object.freeze({
  notas_entrada: 'entradas',
  nota_mercadoria: 'entradas',
  faturamento: 'faturamento',
  nfe: 'faturamento',
  nfse: 'faturamento',
  prolabore: 'folha',
  inss_patronal_esocial: 'folha',
  prolabore_estimado: 'folha',
  prolabore_configurado: 'folha',
  das_estimado: 'fiscal',
  pgdas: 'fiscal',
  extrato: 'banco',
  cmv_estoque: 'estoque',
  depreciacao_imobilizado: 'imobilizado',
  saldo_abertura: 'encerramento',
  encerramento_anual: 'encerramento',
  reversao_encerramento_anual: 'encerramento',
  manual: 'manual',
});

const MODULO_ROTULO = Object.freeze({
  entradas: 'Entradas',
  faturamento: 'Faturamento',
  folha: 'Folha',
  fiscal: 'Fiscal',
  banco: 'Banco',
  estoque: 'Estoque',
  imobilizado: 'Imobilizado',
  encerramento: 'Encerramento',
  manual: 'Manual',
  outros: 'Outros',
});

/** Como o documento entrou na plataforma. */
const CANAL_ROTULO = Object.freeze({
  sieg: 'SIEG',
  upload: 'XML manual',
  api: 'API',
  manual: 'Manual',
});

function moduloDaOrigem(origem) {
  return MODULO_POR_ORIGEM[origem] || 'outros';
}

/**
 * Notas em lote, decifradas — `dados_parseados` é cifrado, JOIN não resolve.
 *
 * Duas consultas: as notas do lote e, só para os documentos que ficaram sem
 * nome, o índice de nomes da empresa. O índice nasce e morre nesta chamada —
 * ver `nomesPorDocumento` para o porquê de não haver cache global.
 */
async function mapaDeNotas(empresaId, ids) {
  if (!ids.length) return new Map();
  const r = await pool.query(
    `SELECT * FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND id = ANY($2::int[])`,
    [empresaId, ids]
  );

  const lidas = r.rows.map((raw) => {
    const nota = notaDoBanco(raw);
    const { contraparte } = contrapartes(nota, nota.dados_parseados || {});
    return { nota, contraparte, emitida: String(nota.sentido || '').toLowerCase() === 'emitida' };
  });

  const semNome = lidas
    .filter((l) => !l.contraparte.nome && l.contraparte.documento)
    .map((l) => l.contraparte.documento);
  const indice = await nomesPorDocumento(empresaId, semNome);

  const mapa = new Map();
  for (const { nota, contraparte, emitida } of lidas) {
    const resolvido = resolverNomeContraparte(contraparte, indice, { consumidorFinal: emitida });
    mapa.set(Number(nota.id), {
      contraparteNome: resolvido.nome,
      contraparteDocumento: contraparte.documento,
      nomeInferido: resolvido.nomeInferido,
      nomeGenerico: resolvido.nomeGenerico,
      sentido: texto(nota.sentido),
      numero: texto(nota.numero_nfse),
    });
  }
  return mapa;
}

/** Sessão de importação que trouxe cada nota (SIEG, upload, API). */
async function mapaDeCanais(ids) {
  if (!ids.length) return new Map();
  const r = await pool.query(
    `SELECT DISTINCT ON (nota) nota, s.origem, s.rotulo, a.nome_arquivo
     FROM fat_import_arquivo a
     JOIN fat_import_sessao s ON s.id = a.sessao_id
     CROSS JOIN LATERAL unnest(a.nota_ids) AS nota
     WHERE nota = ANY($1::int[])
     ORDER BY nota, a.criado_em DESC`,
    [ids]
  );
  const mapa = new Map();
  for (const row of r.rows) {
    mapa.set(Number(row.nota), {
      canal: texto(row.origem),
      rotulo: texto(row.rotulo),
      arquivo: texto(row.nome_arquivo),
    });
  }
  return mapa;
}

async function mapaDeExtratos(empresaId, ids) {
  if (!ids.length) return new Map();
  const r = await pool.query(
    `SELECT id, arquivo_origem, descricao_simples, descricao
     FROM extrato_movimento WHERE empresa_id = $1 AND id = ANY($2::int[])`,
    [empresaId, ids]
  );
  return new Map(r.rows.map((m) => [Number(m.id), {
    arquivo: texto(m.arquivo_origem),
    descricao: texto(m.descricao_simples) || texto(m.descricao),
  }]));
}

async function mapaDeAutores(empresaId, ids) {
  if (!ids.length) return new Map();
  const r = await pool.query(
    `SELECT l.id, u.name AS autor
     FROM lancamento l LEFT JOIN users u ON u.id = l.criado_por
     WHERE l.empresa_id = $1 AND l.id = ANY($2::int[])`,
    [empresaId, ids]
  );
  return new Map(r.rows.map((l) => [Number(l.id), nomeUsuarioLegivel(l.autor)]));
}

/**
 * Procedência de cada lançamento, indexada por id.
 *
 * **Fonte única de "de onde veio"** — usada pela lista de Lançamentos, pela
 * Visão geral e pelos Relatórios (#900). O vínculo é sempre `origem` +
 * `origem_id`; nunca texto do histórico.
 *
 * Custo: no máximo quatro consultas em lote para o conjunto inteiro — nunca
 * uma por linha. A nota precisa ser decifrada em JS, então `JOIN` não resolve.
 *
 * @param {number} empresaId
 * @param {Array<{id:number, origem:string, origemId:any}>} lancamentos
 * @returns {Promise<Map<number, object>>} id do lançamento → procedência
 */
async function mapaDeProcedencia(empresaId, lancamentos) {
  const enriquecidos = await enriquecerLista(empresaId, lancamentos);
  return new Map(enriquecidos.map((l) => [Number(l.id), l.procedencia]));
}

/**
 * Monta a faixa de procedência de cada lançamento da lista.
 *
 * Custo: no máximo quatro consultas em lote para a página inteira — nunca
 * uma por linha. A nota precisa ser decifrada em JS, então não dá para
 * resolver isso com JOIN.
 *
 * @param {number} empresaId
 * @param {Array<{id:number, origem:string, origemId:any}>} lancamentos
 * @returns {Promise<Array>} Os mesmos lançamentos com `modulo` e `procedencia`.
 */
async function enriquecerLista(empresaId, lancamentos) {
  const lista = Array.isArray(lancamentos) ? lancamentos : [];
  if (!lista.length) return lista;

  const idsNota = [];
  const idsExtrato = [];
  const idsManuais = [];
  for (const l of lista) {
    const origem = texto(l.origem) || 'manual';
    const origemId = Number(l.origemId);
    if (ORIGENS_NOTA.includes(origem) && Number.isInteger(origemId)) idsNota.push(origemId);
    else if (origem === 'extrato' && Number.isInteger(origemId)) idsExtrato.push(origemId);
    else if (origem === 'manual') idsManuais.push(Number(l.id));
  }

  const [notas, canais, extratos, autores] = await Promise.all([
    mapaDeNotas(empresaId, [...new Set(idsNota)]),
    mapaDeCanais([...new Set(idsNota)]),
    mapaDeExtratos(empresaId, [...new Set(idsExtrato)]),
    mapaDeAutores(empresaId, [...new Set(idsManuais)]),
  ]);

  return lista.map((l) => {
    const origem = texto(l.origem) || 'manual';
    const origemId = Number(l.origemId);
    const modulo = moduloDaOrigem(origem);
    let procedencia = null;

    if (notas.has(origemId)) {
      const nota = notas.get(origemId);
      const canal = canais.get(origemId);
      procedencia = {
        tipo: 'documento',
        nome: nota.contraparteNome,
        // Nome vindo de outra nota da mesma empresa (`nomeInferido`) ou rótulo
        // de venda a consumidor (`nomeGenerico`) — o front distingue os três.
        nomeInferido: Boolean(nota.nomeInferido),
        nomeGenerico: Boolean(nota.nomeGenerico),
        documento: nota.contraparteDocumento,
        papel: nota.sentido === 'tomada' ? 'Emitente' : 'Destinatário',
        canal: canal ? (CANAL_ROTULO[canal.canal] || canal.canal) : null,
        detalhe: canal?.rotulo || canal?.arquivo || null,
      };
    } else if (extratos.has(origemId)) {
      const m = extratos.get(origemId);
      procedencia = { tipo: 'extrato', nome: m.descricao, canal: 'OFX', detalhe: m.arquivo };
    } else if (origem === 'prolabore_configurado') {
      procedencia = { tipo: 'sistema', nome: 'Valor bruto cadastrado na empresa', canal: 'Configurações', detalhe: null };
    } else if (origem === 'prolabore_estimado') {
      procedencia = { tipo: 'estimado', nome: 'Estimado pelo sistema', canal: 'Estimativa', detalhe: null };
    } else if (origem === 'das_estimado') {
      procedencia = { tipo: 'estimado', nome: 'DAS estimado — sem PGDAS na competência', canal: 'Estimativa', detalhe: null };
    } else if (origem === 'pgdas') {
      procedencia = { tipo: 'declarado', nome: 'PGDAS declarado', canal: 'Simples Nacional', detalhe: null };
    } else if (origem === 'manual') {
      const autor = autores.get(Number(l.id));
      procedencia = { tipo: 'manual', nome: autor ? `Lançado à mão por ${autor}` : 'Lançado à mão', canal: 'Manual', detalhe: null };
    } else if (ORIGENS_NOTA.includes(origem)) {
      // Origem é documento, mas a nota sumiu do banco — não inventar rótulo.
      procedencia = { tipo: 'ausente', nome: 'Documento de origem não encontrado', canal: null, detalhe: null };
    } else {
      procedencia = { tipo: 'sistema', nome: ORIGEM_ROTULO[origem] || origem, canal: null, detalhe: null };
    }

    return { ...l, modulo, moduloRotulo: MODULO_ROTULO[modulo], procedencia };
  });
}

/**
 * Movimento do período agregado por **conta × contraparte real** (#900).
 *
 * É o que alimenta a abertura "Por entidade" do Balancete, Balanço e DRE.
 * A contraparte sai do vínculo `origem_id` → nota → CNPJ, **não** de regex
 * sobre o texto do histórico: o histórico muitas vezes não traz o CNPJ, e o
 * vínculo sim.
 *
 * @returns {Promise<Map<number, Array<object>>>} conta_id → entidades ordenadas
 *   por movimento decrescente.
 */
async function entidadesPorConta(empresaId, compIni, compFim) {
  const r = await pool.query(
    `SELECT lp.conta_id,
            l.origem,
            l.origem_id,
            COALESCE(SUM(lp.debito), 0)::numeric AS debito,
            COALESCE(SUM(lp.credito), 0)::numeric AS credito,
            COUNT(DISTINCT l.id)::int AS qtd
     FROM lancamento_partida lp
     JOIN lancamento l ON l.id = lp.lancamento_id
     WHERE l.empresa_id = $1 AND l.competencia >= $2 AND l.competencia <= $3
     GROUP BY lp.conta_id, l.origem, l.origem_id`,
    [empresaId, compIni, compFim]
  );
  if (!r.rows.length) return new Map();

  const idsNota = [...new Set(
    r.rows
      .filter((row) => ORIGENS_NOTA.includes(texto(row.origem)) && Number.isInteger(Number(row.origem_id)))
      .map((row) => Number(row.origem_id))
  )];
  const notas = await mapaDeNotas(empresaId, idsNota);

  const porConta = new Map();
  for (const row of r.rows) {
    const contaId = Number(row.conta_id);
    const nota = notas.get(Number(row.origem_id));
    const origem = texto(row.origem) || 'manual';

    // Sem documento identificável, a origem é a própria entidade — assim o
    // total por entidade sempre fecha com o total da conta.
    // Consumidor final tem documento, então cada CPF continua sendo uma linha
    // própria — o rótulo troca, o agrupamento não.
    const chave = nota?.contraparteDocumento
      || (nota?.contraparteNome ? `nome:${nota.contraparteNome}` : `origem:${origem}`);
    const nome = nota?.contraparteNome || ORIGEM_ROTULO[origem] || origem;
    const nomeInferido = Boolean(nota?.nomeInferido);
    // Sem nome de contraparte a linha exibe o rótulo da origem — que também é
    // rótulo, não nome próprio.
    const nomeGenerico = nota?.contraparteNome ? Boolean(nota.nomeGenerico) : true;

    if (!porConta.has(contaId)) porConta.set(contaId, new Map());
    const mapa = porConta.get(contaId);
    const atual = mapa.get(chave) || {
      documento: nota?.contraparteDocumento || null,
      nome,
      nomeInferido,
      nomeGenerico,
      origem,
      temDocumento: Boolean(nota),
      debito: 0,
      credito: 0,
      qtd: 0,
    };
    // O mesmo documento pode chegar por notas diferentes: nome próprio da nota
    // manda sobre nome inferido ou rótulo.
    if ((atual.nomeInferido || atual.nomeGenerico) && !nomeInferido && !nomeGenerico) {
      atual.nome = nome;
      atual.nomeInferido = false;
      atual.nomeGenerico = false;
    } else if (atual.nomeGenerico && nomeInferido) {
      atual.nome = nome;
      atual.nomeInferido = true;
      atual.nomeGenerico = false;
    }
    atual.debito += Number(row.debito || 0);
    atual.credito += Number(row.credito || 0);
    atual.qtd += Number(row.qtd || 0);
    mapa.set(chave, atual);
  }

  const saida = new Map();
  for (const [contaId, mapa] of porConta) {
    const lista = [...mapa.values()]
      .map((e) => ({
        ...e,
        debito: Math.round(e.debito * 100) / 100,
        credito: Math.round(e.credito * 100) / 100,
      }))
      .sort((a, b) => (b.debito + b.credito) - (a.debito + a.credito) || a.nome.localeCompare(b.nome));
    saida.set(contaId, lista);
  }
  return saida;
}

/** Contadores por módulo, para os chips de filtro. */
function contarModulos(lancamentos) {
  const contagem = new Map();
  for (const l of lancamentos || []) {
    const m = l.modulo || 'outros';
    contagem.set(m, (contagem.get(m) || 0) + 1);
  }
  return [...contagem]
    .map(([id, total]) => ({ id, rotulo: MODULO_ROTULO[id] || id, total }))
    .sort((a, b) => b.total - a.total || a.rotulo.localeCompare(b.rotulo));
}

module.exports = {
  detalhar,
  enriquecerLista,
  mapaDeProcedencia,
  entidadesPorConta,
  contarModulos,
  // Expostos para o gate de teste — resolução de nome é regra de negócio.
  construirIndiceNomes,
  resolverNomeContraparte,
  nomesPorDocumento,
  SQL_NOMES_POR_DOCUMENTO,
  ROTULO_CONSUMIDOR_FINAL,
  ORIGEM_ROTULO,
  MODULO_ROTULO,
  nomeUsuarioLegivel,
};
