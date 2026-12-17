/**
 * Relatórios estilo Domínio — balancete, DRE, balanço patrimonial e razão.
 * Hierarquia do plano SPED da empresa; saldos por competência dos lançamentos.
 */
const { pool } = require('../../config/database');
const { assertEmpresa, round2 } = require('./contabilidade.helpers');
const { parsePeriodoRelatorio } = require('./relatorio-periodo.helpers');
const planoContasService = require('./plano-contas.service');
const lancamentoOrigem = require('./lancamento-origem.service');

function calcSaldo(tipo, debito, credito) {
  let saldo = Number(debito || 0) - Number(credito || 0);
  if (tipo === 'P' || tipo === 'PL' || tipo === 'R') saldo = Number(credito || 0) - Number(debito || 0);
  if (tipo === 'DR') saldo = Number(debito || 0) - Number(credito || 0);
  return round2(saldo);
}

function formatSaldoDom(tipo, valor) {
  const v = round2(valor);
  if (Math.abs(v) < 0.005) return { texto: '0,00', natureza: '' };
  const abs = Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (tipo === 'A' || tipo === 'D' || tipo === 'DR') {
    return { texto: v >= 0 ? `${abs}D` : `${abs}C`, natureza: v >= 0 ? 'D' : 'C' };
  }
  return { texto: v >= 0 ? `${abs}C` : `${abs}D`, natureza: v >= 0 ? 'C' : 'D' };
}

function codigoPai(codigo) {
  const parts = String(codigo).split('.');
  if (parts.length <= 1) return null;
  parts.pop();
  return parts.join('.');
}

async function listarContasEmpresa(empresaId) {
  const r = await pool.query(
    `SELECT id, codigo, descricao, tipo, nivel, analitica, pai_id, referencial_codigo, origem, slug
     FROM empresa_plano_conta
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY codigo`,
    [empresaId]
  );
  // tipo é CHAR(2): 'A' vem como 'A ' (com espaço). Apara para casar nas
  // comparações exatas (calcSaldo, filtro A/P/PL do balanço, natureza D/C).
  return r.rows.map((row) => ({ ...row, tipo: String(row.tipo || '').trim() }));
}

async function carregarMovimentosContas(empresaId, compIni, compFim) {
  const r = await pool.query(
    `SELECT
       epc.id,
       COALESCE(SUM(lp.debito) FILTER (
         WHERE l.competencia >= $2 AND l.competencia <= $3
       ), 0) AS debito,
       COALESCE(SUM(lp.credito) FILTER (
         WHERE l.competencia >= $2 AND l.competencia <= $3
       ), 0) AS credito,
       COALESCE(SUM(lp.debito) FILTER (
         WHERE l.competencia < $2
       ), 0) AS deb_ant,
       COALESCE(SUM(lp.credito) FILTER (
         WHERE l.competencia < $2
       ), 0) AS cred_ant,
       COUNT(DISTINCT l.id) FILTER (
         WHERE l.competencia >= $2 AND l.competencia <= $3
       )::int AS qtd_movimentos
     FROM empresa_plano_conta epc
     LEFT JOIN lancamento_partida lp ON lp.conta_id = epc.id
     LEFT JOIN lancamento l ON l.id = lp.lancamento_id AND l.empresa_id = $1
     WHERE epc.empresa_id = $1
     GROUP BY epc.id`,
    [empresaId, compIni, compFim]
  );
  const map = new Map();
  for (const row of r.rows) {
    map.set(row.id, {
      debito: round2(row.debito),
      credito: round2(row.credito),
      debAnt: round2(row.deb_ant),
      credAnt: round2(row.cred_ant),
      qtdMovimentos: Number(row.qtd_movimentos) || 0,
    });
  }
  return map;
}

function montarLinhaConta(conta, mov) {
  const saldoAnterior = calcSaldo(conta.tipo, mov.debAnt, mov.credAnt);
  const saldoAtual = calcSaldo(
    conta.tipo,
    mov.debAnt + mov.debito,
    mov.credAnt + mov.credito
  );
  const sa = formatSaldoDom(conta.tipo, saldoAnterior);
  const sat = formatSaldoDom(conta.tipo, saldoAtual);
  return {
    id: conta.id,
    codigo: conta.codigo,
    descricao: conta.descricao,
    tipo: conta.tipo,
    nivel: conta.nivel,
    analitica: conta.analitica,
    paiId: conta.pai_id,
    referencialCodigo: conta.referencial_codigo,
    saldoAnterior: saldoAnterior,
    saldoAnteriorFmt: sa.texto,
    saldoAnteriorNatureza: sa.natureza,
    debito: mov.debito,
    credito: mov.credito,
    saldoAtual: saldoAtual,
    saldoAtualFmt: sat.texto,
    saldoAtualNatureza: sat.natureza,
    temMovimento: mov.debito > 0 || mov.credito > 0 || Math.abs(saldoAnterior) > 0.005 || Math.abs(saldoAtual) > 0.005,
    qtdMovimentos: mov.qtdMovimentos || 0,
    // Contrapartes reais que moveram a conta (#900) — vêm do vínculo
    // `origem_id` → nota, nunca de texto do histórico.
    entidades: mov.entidades || [],
    entidadeDocumento: mov.entidades?.[0]?.documento || null,
  };
}

function rollupSinteticas(contas, linhasMap) {
  const analiticas = contas.filter((c) => c.analitica);
  for (const conta of contas) {
    if (conta.analitica) continue;
    let debito = 0;
    let credito = 0;
    let debAnt = 0;
    let credAnt = 0;
    let qtdMovimentos = 0;
    // Soma todos os descendentes analíticos pelo prefixo. O plano pode pular
    // níveis (ex.: sintética .02 e analítica .02.01.0001 sem a conta .02.01),
    // então depender apenas do filho direto zera indevidamente o sintético.
    for (const f of analiticas) {
      if (!String(f.codigo).startsWith(`${conta.codigo}.`)) continue;
      const ln = linhasMap.get(f.id);
      if (!ln) continue;
      debito += ln.debito;
      credito += ln.credito;
      debAnt += ln.debAnt ?? 0;
      credAnt += ln.credAnt ?? 0;
      qtdMovimentos += ln.qtdMovimentos ?? 0;
    }
    linhasMap.set(conta.id, {
      debito: round2(debito),
      credito: round2(credito),
      debAnt: round2(debAnt),
      credAnt: round2(credAnt),
      qtdMovimentos,
    });
  }
}

function movTemSaldo(mov) {
  if (!mov) return false;
  return (mov.debito || 0) > 0.005
    || (mov.credito || 0) > 0.005
    || Math.abs(mov.debAnt || 0) > 0.005
    || Math.abs(mov.credAnt || 0) > 0.005;
}

function mapaCodigoReduzido(contas) {
  const sorted = [...contas].sort((a, b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
  const map = new Map();
  sorted.forEach((c, i) => map.set(c.id, i + 1));
  return map;
}

function enriquecerLinhaRelatorio(linha, reduzidoMap) {
  return {
    ...linha,
    codigoReduzido: reduzidoMap.get(linha.id) || 0,
    classificacao: linha.codigo,
  };
}

function filtrarLinhasVisiveis(contas, linhasMap, tipos = null) {
  const reduzidoMap = mapaCodigoReduzido(contas);
  const out = [];
  for (const conta of contas) {
    if (tipos && !tipos.includes(conta.tipo)) continue;
    const mov = linhasMap.get(conta.id) || { debito: 0, credito: 0, debAnt: 0, credAnt: 0 };
    const linha = enriquecerLinhaRelatorio(montarLinhaConta(conta, mov), reduzidoMap);
    if (conta.analitica) {
      if (!linha.temMovimento) continue;
    } else {
      const temDescendente = contas.some((c) => (
        String(c.codigo).startsWith(`${conta.codigo}.`) && movTemSaldo(linhasMap.get(c.id))
      ));
      if (!temDescendente && !linha.temMovimento) continue;
    }
    out.push(linha);
  }
  return out.sort((a, b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
}

function chaveDescricaoDuplicada(descricao) {
  return String(descricao || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b\d{11,14}\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function anotarNomesEmNaturezasDistintas(linhas, contas) {
  const contaPorCodigo = new Map(contas.map((c) => [String(c.codigo), c]));
  const grupos = new Map();
  for (const linha of linhas) {
    if (!linha.analitica || !linha.temMovimento) continue;
    const chave = chaveDescricaoDuplicada(linha.descricao);
    if (chave.length < 4) continue;
    const ref = String(linha.referencialCodigo || linha.codigo);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push({ linha, ref });
  }
  for (const ocorrencias of grupos.values()) {
    const refs = [...new Set(ocorrencias.map((o) => o.ref))];
    if (refs.length < 2) continue;
    for (const ocorrencia of ocorrencias) {
      const atual = contaPorCodigo.get(ocorrencia.ref)?.descricao || ocorrencia.ref;
      const outros = refs.filter((ref) => ref !== ocorrencia.ref)
        .map((ref) => contaPorCodigo.get(ref)?.descricao || ref);
      ocorrencia.linha.observacao = `Mantida em ${atual} pela natureza deste lançamento; a mesma entidade também aparece em ${outros.join(', ')}.`;
    }
  }
  return linhas;
}

function linhaPorCodigo(linhas, codigo) {
  return linhas.find((l) => l.codigo === codigo) || null;
}

function vazioResumo() {
  return {
    debito: 0,
    credito: 0,
    saldoAtual: 0,
    saldoAnterior: 0,
    saldoAtualFmt: '0,00',
    saldoAnteriorFmt: '0,00',
  };
}

function toResumoLinha(src, tipoFmt) {
  if (!src) return vazioResumo();
  const sat = formatSaldoDom(tipoFmt || src.tipo || 'A', src.saldoAtual);
  const sa = formatSaldoDom(tipoFmt || src.tipo || 'A', src.saldoAnterior);
  return {
    debito: round2(src.debito),
    credito: round2(src.credito),
    saldoAtual: round2(src.saldoAtual),
    saldoAnterior: round2(src.saldoAnterior),
    saldoAtualFmt: sat.texto,
    saldoAnteriorFmt: sa.texto,
    saldoAtualNatureza: sat.natureza,
    saldoAnteriorNatureza: sa.natureza,
  };
}

function somarResumo(a, b, tipoFmt) {
  const debito = round2((a?.debito || 0) + (b?.debito || 0));
  const credito = round2((a?.credito || 0) + (b?.credito || 0));
  const saldoAtual = round2((a?.saldoAtual || 0) + (b?.saldoAtual || 0));
  const saldoAnterior = round2((a?.saldoAnterior || 0) + (b?.saldoAnterior || 0));
  const sat = formatSaldoDom(tipoFmt, saldoAtual);
  const sa = formatSaldoDom(tipoFmt, saldoAnterior);
  return {
    debito, credito, saldoAtual, saldoAnterior,
    saldoAtualFmt: sat.texto,
    saldoAnteriorFmt: sa.texto,
    saldoAtualNatureza: sat.natureza,
    saldoAnteriorNatureza: sa.natureza,
  };
}

/** Resumo final no estilo Domínio (grupos + devedoras/credoras + resultado). */
function montarResumoBalancete(linhas) {
  const ativo = toResumoLinha(linhaPorCodigo(linhas, '1'), 'A');
  const passivo = toResumoLinha(linhaPorCodigo(linhas, '2'), 'P');
  const pl = toResumoLinha(linhaPorCodigo(linhas, '2.03'), 'PL');
  const receitas = toResumoLinha(linhaPorCodigo(linhas, '3'), 'R');
  const despesas = toResumoLinha(linhaPorCodigo(linhas, '4'), 'D');
  const resultadoMes = round2(
    (receitas.credito - receitas.debito) - (despesas.debito - despesas.credito)
  );
  const grupos = [
    { id: 'ativo', descricao: 'ATIVO', ...ativo },
    { id: 'passivo', descricao: 'PASSIVO', ...passivo },
    { id: 'pl', descricao: 'PATRIMÔNIO LÍQUIDO', ...pl },
    { id: 'despesas', descricao: 'CONTAS DE RESULTADOS — CUSTOS E DESPESAS', ...despesas },
    { id: 'receitas', descricao: 'CONTAS DE RESULTADO — RECEITAS', ...receitas },
  ];
  return {
    grupos,
    contasDevedoras: somarResumo(ativo, despesas, 'A'),
    contasCredoras: somarResumo(passivo, receitas, 'P'),
    resultadoMes,
    resultadoExercicio: resultadoMes,
    resultadoMesFmt: formatSaldoDom('R', resultadoMes).texto,
    resultadoExercicioFmt: formatSaldoDom('R', resultadoMes).texto,
  };
}

function isContaResultado(conta) {
  const cod = String(conta.codigo || '');
  return conta.tipo === 'R' || conta.tipo === 'D' || conta.tipo === 'DR'
    || cod.startsWith('3.') || cod.startsWith('4.');
}

async function prepararBase(userId, empresaId, periodoQuery) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  await planoContasService.sincronizarReferencialDoJson(empresaId);
  await planoContasService.sincronizarNomesBancos(empresaId);
  await planoContasService.garantirSlugsRegras(empresaId);
  await planoContasService.sincronizarSinteticasFaltantes(empresaId);
  await planoContasService.sincronizarTiposContasReferencial(empresaId);
  const periodo = parsePeriodoRelatorio(periodoQuery);
  const contas = await listarContasEmpresa(empresaId);
  const movMap = await carregarMovimentosContas(empresaId, periodo.compIni, periodo.compFim);
  const entidadesMap = await lancamentoOrigem.entidadesPorConta(
    empresaId,
    periodo.compIni,
    periodo.compFim
  );

  const linhasMap = new Map();
  for (const c of contas) {
    const mov = movMap.get(c.id) || { debito: 0, credito: 0, debAnt: 0, credAnt: 0 };
    linhasMap.set(c.id, { ...mov, entidades: entidadesMap.get(c.id) || [] });
  }
  rollupSinteticas(contas, linhasMap);

  return { empresa, periodo, contas, linhasMap };
}

async function balanceteHierarquico(userId, empresaId, periodoQuery) {
  const base = await prepararBase(userId, empresaId, periodoQuery);
  if (!base) return null;
  const linhasCompletas = anotarNomesEmNaturezasDistintas(
    filtrarLinhasVisiveis(base.contas, base.linhasMap),
    base.contas
  );
  let linhas = linhasCompletas;
  const formato = String(periodoQuery?.formato || 'entidade');
  if (formato === 'sintetico') linhas = linhas.filter((l) => !l.analitica);
  if (formato === 'entidade') linhas = linhas.filter((l) => !l.analitica || !l.referencialCodigo || l.codigo === l.referencialCodigo || l.qtdMovimentos >= 2);
  return {
    periodo: base.periodo,
    empresa: {
      razaoSocial: base.empresa.razao_social,
      cnpj: base.empresa.cnpj,
    },
    formato,
    linhas,
    resumo: montarResumoBalancete(linhasCompletas),
  };
}

function calcularResultadoExercicio(contas, linhasMap) {
  const linhas = filtrarLinhasVisiveis(contas, linhasMap);
  let resultado = 0;
  for (const l of linhas) {
    if (!l.analitica) continue;
    const conta = contas.find((c) => c.id === l.id);
    if (!conta || !isContaResultado(conta)) continue;
    if (conta.tipo === 'R' || conta.tipo === 'DR') resultado += l.saldoAtual;
    else if (conta.tipo === 'D') resultado -= l.saldoAtual;
    else if (String(l.codigo).startsWith('3.')) resultado += l.saldoAtual;
    else if (String(l.codigo).startsWith('4.')) resultado -= l.saldoAtual;
  }
  return round2(resultado);
}

async function balancoPatrimonial(userId, empresaId, periodoQuery) {
  const base = await prepararBase(userId, empresaId, periodoQuery);
  if (!base) return null;
  let linhas = anotarNomesEmNaturezasDistintas(
    filtrarLinhasVisiveis(base.contas, base.linhasMap, ['A', 'P', 'PL']), base.contas
  );
  const formato = String(periodoQuery?.formato || 'entidade');
  if (formato === 'sintetico') linhas = linhas.filter((l) => !l.analitica);
  if (formato === 'entidade') linhas = linhas.filter((l) => !l.analitica || !l.referencialCodigo || l.codigo === l.referencialCodigo || l.qtdMovimentos >= 2);
  const resultadoClassificado = calcularResultadoExercicio(base.contas, base.linhasMap);

  const totais = { ativo: 0, passivo: 0, patrimonio: 0 };
  for (const l of linhas) {
    if (!l.analitica) continue;
    if (l.tipo === 'A') totais.ativo += l.saldoAtual;
    if (l.tipo === 'P') totais.passivo += l.saldoAtual;
    if (l.tipo === 'PL') totais.patrimonio += l.saldoAtual;
  }

  const ativo = round2(totais.ativo);
  const passivoPlAntesResultado = round2(totais.passivo + totais.patrimonio);
  const diferencaAntesResultado = round2(ativo - passivoPlAntesResultado);
  // Enquanto o encerramento ainda não transferiu as contas 3/4 ao PL, a própria
  // equação patrimonial dos lançamentos dobrados determina o resultado pendente
  // de transferência. A auditoria de partidas continua sendo o gate de origem.
  const resultadoExercicio = diferencaAntesResultado;
  const incluirResultadoNoPl = Math.abs(resultadoClassificado) > 0.005
    && Math.abs(resultadoExercicio) > 0.005;
  if (incluirResultadoNoPl) {
    linhas.push({
      id: 'resultado-acumulado-gerencial',
      codigo: '2.03.04.99',
      classificacao: '2.03.04.99',
      codigoReduzido: '',
      descricao: 'RESULTADO ACUMULADO DO PERÍODO',
      tipo: 'PL',
      nivel: 4,
      analitica: true,
      saldoAtual: resultadoExercicio,
      saldoAtualFmt: formatSaldoDom('PL', resultadoExercicio).texto,
      saldoAtualNatureza: formatSaldoDom('PL', resultadoExercicio).natureza,
      saldoAnterior: 0,
      saldoAnteriorFmt: '0,00',
      saldoAnteriorNatureza: '',
      debito: 0,
      credito: 0,
    });
    totais.patrimonio = round2(totais.patrimonio + resultadoExercicio);
  }
  const passivoMaisPl = round2(totais.passivo + totais.patrimonio);

  return {
    periodo: base.periodo,
    empresa: {
      razaoSocial: base.empresa.razao_social,
      cnpj: base.empresa.cnpj,
    },
    formato,
    linhas,
    resultadoExercicio,
    totais: {
      ativo,
      passivo: round2(totais.passivo),
      patrimonio: round2(totais.patrimonio),
      passivoMaisPl,
      diferenca: round2(ativo - passivoMaisPl),
      resultadoIncluidoNoPl: incluirResultadoNoPl,
    },
  };
}

function ehGrupoReceita(codigo) {
  const c = String(codigo || '');
  return c.startsWith('3.01.01') || c.startsWith('3.01.03');
}

function dreGrupoRaiz(codigo, slug) {
  const c = String(codigo || '');
  const texto = `${slug || ''}`.toLowerCase();
  if (/\bedp\b|bandeen|energia|elektro/.test(texto)) return 'desp_energia';
  if (/sabesp|saneamento|\bagua\b/.test(texto)) return 'desp_agua';
  if (/giga|housenet|sumicity|telecom|internet|telefon|\bclaro\b|\bvivo\b/.test(texto)) return 'desp_internet';
  // O prefixo legado `pf:` identifica como a subconta foi criada, não prova
  // que a despesa seja serviço prestado por pessoa física. A natureza do DRE
  // deve vir primeiro do código/referencial contábil.
  if (c.startsWith('3.01.02')) return 'deducoes';
  if (c.startsWith('3.01.03')) return 'rec_fin';
  if (c.startsWith('3.01.01.09')) return 'outras_receitas';
  if (c.startsWith('3.01.01.01')) return 'rec_mercadorias';
  if (c.startsWith('3.01.01.02')) return 'rec_servicos';
  if (c.startsWith('3.01.01')) return 'receita';
  if (c.startsWith('3.05')) return 'provisao_ir';
  if (c.startsWith('4.01')) return 'custos';
  if (c.startsWith('4.02.04')) return 'desp_nao_op';
  if (c.startsWith('4.02.03.01')) return 'desp_fin';
  if (c.startsWith('4.02.02.03')) return 'desp_trib';
  if (c.startsWith('4.02.02.01')) return 'desp_rh';
  if (c.startsWith('4.02.02.02')) return 'desp_aluguel';
  if (c.startsWith('4.02.02.04.03')) return 'desp_servicos_pj';
  if (c.startsWith('4.02.02.04.04')) return 'desp_deprec';
  if (c.startsWith('4.02.02.04')) return 'desp_gerais';
  if (c.startsWith('4.02.02.05')) return 'desp_outras';
  if (c.startsWith('4.02.01')) return 'desp_rh';
  if (c.startsWith('4.02.02')) return 'desp_gerais';
  if (c.startsWith('4.02.03.02')) return 'desp_trib_sn';
  if (c.startsWith('4.02')) return 'desp_outras';
  return 'outros';
}

const DRE_SUBGRUPOS_DESP = [
  { key: 'desp_rh', titulo: 'Despesas com Pessoal' },
  { key: 'desp_aluguel', titulo: 'Aluguéis e Arrendamentos' },
  { key: 'desp_trib', titulo: 'Impostos, Taxas e Contribuições' },
  { key: 'desp_energia', titulo: 'Energia Elétrica' },
  { key: 'desp_agua', titulo: 'Água e Saneamento' },
  { key: 'desp_internet', titulo: 'Internet e Telefonia' },
  { key: 'desp_gerais', titulo: 'Despesas Gerais' },
  { key: 'desp_servicos_pj', titulo: 'Serviços de Terceiros — Pessoa Jurídica' },
  { key: 'desp_deprec', titulo: 'Depreciações e Amortizações' },
  { key: 'desp_servicos_pf', titulo: 'Serviços de Terceiros (PF)' },
  { key: 'desp_outras', titulo: 'Outras Despesas Operacionais' },
  { key: 'desp_fin', titulo: 'Despesas Financeiras' },
  { key: 'desp_trib_sn', titulo: 'Despesas Tributárias (Simples)' },
];

function movimentoPeriodoDre(linha) {
  const codigo = linha.codigo || '';
  const ehReceita = ehGrupoReceita(codigo);
  if (ehReceita) return round2(linha.credito - linha.debito);
  if (codigo.startsWith('3.01.02')) return round2(linha.debito - linha.credito);
  return round2(linha.debito - linha.credito);
}

function agregarPorReferencial(contasGrupo, contas) {
  const map = new Map();
  for (const c of contasGrupo) {
    const conta = contas.find((x) => x.id === c.id);
    const ref = (conta && conta.referencial_codigo) || c.codigo;
    const pai = contas.find((x) => x.codigo === ref);
    const descricao = pai?.descricao || c.descricao;
    if (!map.has(ref)) {
      map.set(ref, {
        codigo: ref,
        descricao,
        valorPeriodo: 0,
        ehReceita: c.ehReceita,
        entidades: [],
      });
    }
    const row = map.get(ref);
    row.valorPeriodo = round2(row.valorPeriodo + c.valorPeriodo);
    // Contas diferentes viram uma linha: as contrapartes vêm junto, somadas
    // por documento, senão a abertura "Por entidade" perde o detalhe.
    row.entidades = mesclarEntidades(row.entidades, c.entidades);
  }
  return [...map.values()].filter((r) => Math.abs(r.valorPeriodo) >= 0.005);
}

/** Junta entidades de contas que viraram uma linha só, somando por documento. */
function mesclarEntidades(...listas) {
  const mapa = new Map();
  for (const lista of listas) {
    for (const e of lista || []) {
      const chave = e.documento || `nome:${e.nome}`;
      const atual = mapa.get(chave);
      if (atual) {
        atual.debito = round2(atual.debito + e.debito);
        atual.credito = round2(atual.credito + e.credito);
        atual.qtd += e.qtd;
      } else {
        mapa.set(chave, { ...e });
      }
    }
  }
  return [...mapa.values()].sort((a, b) => (b.debito + b.credito) - (a.debito + a.credito));
}

/**
 * DRE gerencial: preserva o nome da subconta quando a entidade apareceu duas
 * ou mais vezes no período. Ocorrências isoladas continuam agrupadas para o
 * demonstrativo não virar uma listagem extensa (o Razão mantém 100% do detalhe).
 */
function detalharEntidadesRecorrentes(contasGrupo, contas) {
  const recorrentesMap = new Map();
  const isoladas = [];
  for (const c of contasGrupo) {
    const conta = contas.find((x) => x.id === c.id);
    const ref = (conta && conta.referencial_codigo) || c.codigo;
    const ehSubconta = String(c.codigo) !== String(ref);
    if (ehSubconta && Number(c.qtdMovimentos || 0) >= 2) {
      const nomeKey = String(c.descricao || '').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/liquidacao boleto|pagamento pix|pix.deb/gi, '')
        .replace(/\b\d{11,14}\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
      const key = c.entidadeDocumento ? `doc:${c.entidadeDocumento}` : `nome:${nomeKey}`;
      const atual = recorrentesMap.get(key);
      if (atual) {
        atual.valorPeriodo = round2(atual.valorPeriodo + c.valorPeriodo);
        atual.entidades = mesclarEntidades(atual.entidades, c.entidades);
        if (!atual.alias.includes(c.descricao)) atual.alias.push(c.descricao);
        atual.descricao = atual.alias.join(' / ');
      } else {
        recorrentesMap.set(key, {
          codigo: c.codigo,
          descricao: c.descricao,
          alias: [c.descricao],
          valorPeriodo: c.valorPeriodo,
          ehReceita: c.ehReceita,
          entidades: c.entidades || [],
          observacao: c.observacao || null,
        });
      }
    } else {
      isoladas.push(c);
    }
  }
  const recorrentes = [...recorrentesMap.values()].map(({ alias, ...c }) => c);
  const outros = agregarPorReferencial(isoladas, contas).map((c) => ({
    ...c,
    descricao: recorrentes.length ? `Outros — ${c.descricao}` : c.descricao,
  }));
  return [...recorrentes, ...outros].sort((a, b) => (
    Math.abs(b.valorPeriodo) - Math.abs(a.valorPeriodo)
  ));
}

function contasNoFormato(contasGrupo, contas, formato) {
  if (formato === 'sintetico') return agregarPorReferencial(contasGrupo, contas);
  if (formato === 'completo') {
    return contasGrupo.map((c) => ({
      codigo: c.codigo,
      descricao: c.descricao,
      valorPeriodo: c.valorPeriodo,
      ehReceita: c.ehReceita,
      entidades: c.entidades || [],
      observacao: c.observacao || null,
    })).sort((a, b) => Math.abs(b.valorPeriodo) - Math.abs(a.valorPeriodo));
  }
  return detalharEntidadesRecorrentes(contasGrupo, contas);
}

function pushGrupoContas(itens, contas, { nivel = 1, sinal = 1 } = {}) {
  let sub = 0;
  for (const c of contas) {
    sub += c.valorPeriodo;
    itens.push({
      tipo: 'conta',
      descricao: c.descricao,
      codigo: c.codigo,
      nivel,
      valor: round2(c.valorPeriodo * sinal),
      entidades: c.entidades || [],
      observacao: c.observacao || null,
    });
  }
  return sub;
}

async function dreHierarquica(userId, empresaId, periodoQuery) {
  const formato = ['sintetico', 'entidade', 'completo'].includes(String(periodoQuery?.formato))
    ? String(periodoQuery.formato) : 'entidade';
  const base = await prepararBase(userId, empresaId, periodoQuery);
  if (!base) return null;

  const slugPorId = new Map(base.contas.map((c) => [c.id, c.slug]));

  const linhasTodas = anotarNomesEmNaturezasDistintas(
    filtrarLinhasVisiveis(base.contas, base.linhasMap), base.contas
  );
  const linhasConta = linhasTodas.filter((l) => {
    const conta = base.contas.find((c) => c.id === l.id);
    return l.analitica && conta && isContaResultado(conta);
  });

  const grupos = new Map();
  for (const l of linhasConta) {
    const slug = slugPorId.get(l.id);
    const valorPeriodo = movimentoPeriodoDre(l);
    if (Math.abs(valorPeriodo) < 0.005) continue;
    const g = dreGrupoRaiz(l.codigo, slug);
    if (!grupos.has(g)) grupos.set(g, []);
    const ehReceita = ehGrupoReceita(l.codigo);
    grupos.get(g).push({ ...l, slug, valorPeriodo, ehReceita });
  }

  const itens = [];
  let receitaBruta = 0;
  let totalDeducoes = 0;
  let totalCustos = 0;
  let totalDespesas = 0;
  let receitaFin = 0;
  let outrasRec = 0;
  let totalNaoOp = 0;
  let totalProvisao = 0;

  const fmt = (g) => contasNoFormato(grupos.get(g) || [], base.contas, formato);
  const recMerc = fmt('rec_mercadorias');
  const recServ = fmt('rec_servicos');
  const recGeral = fmt('receita');

  itens.push({ tipo: 'grupo', descricao: 'RECEITA BRUTA', nivel: 0, valor: null });
  receitaBruta += pushGrupoContas(itens, recMerc, { nivel: 1 });
  receitaBruta += pushGrupoContas(itens, recServ, { nivel: 1 });
  receitaBruta += pushGrupoContas(itens, recGeral, { nivel: 1 });
  itens.push({
    tipo: 'subtotal',
    descricao: 'Total receita bruta',
    nivel: 0,
    valor: round2(receitaBruta),
  });

  const deducoes = agregarPorReferencial(grupos.get('deducoes') || [], base.contas);
  itens.push({ tipo: 'grupo', descricao: '(-) DEDUÇÕES DA RECEITA BRUTA', nivel: 0, valor: null });
  if (deducoes.length) {
    totalDeducoes = pushGrupoContas(itens, deducoes, { nivel: 1, sinal: -1 });
  } else {
    itens.push({
      tipo: 'info',
      descricao: 'ISS / PIS / COFINS / DAS (sem lançamento no período)',
      nivel: 1,
      valor: 0,
    });
  }

  const receitaLiquida = round2(receitaBruta - totalDeducoes);
  itens.push({
    tipo: 'subtotal',
    descricao: '= RECEITA LÍQUIDA',
    nivel: 0,
    valor: receitaLiquida,
    destaque: true,
  });

  const custos = fmt('custos');
  if (custos.length) {
    itens.push({ tipo: 'grupo', descricao: '(-) CUSTOS', nivel: 0, valor: null });
    totalCustos = pushGrupoContas(itens, custos, { nivel: 1, sinal: -1 });
  }

  const lucroBruto = round2(receitaLiquida - totalCustos);
  itens.push({
    tipo: 'subtotal',
    descricao: '= LUCRO BRUTO',
    nivel: 0,
    valor: lucroBruto,
    destaque: true,
  });

  const temDespesa = DRE_SUBGRUPOS_DESP.some((sg) => (grupos.get(sg.key) || []).length);
  if (temDespesa) {
    itens.push({ tipo: 'grupo', descricao: 'DESPESAS OPERACIONAIS', nivel: 0, valor: null });
    for (const sg of DRE_SUBGRUPOS_DESP) {
      const contas = fmt(sg.key);
      if (!contas.length) continue;
      itens.push({ tipo: 'grupo', descricao: sg.titulo, nivel: 1, valor: null });
      const sub = pushGrupoContas(itens, contas, { nivel: 2, sinal: -1 });
      totalDespesas += sub;
      itens.push({
        tipo: 'subtotal',
        descricao: `Total ${sg.titulo}`,
        nivel: 1,
        valor: round2(-sub),
      });
    }
  }

  const outras = fmt('outras_receitas');
  if (outras.length) {
    itens.push({ tipo: 'grupo', descricao: 'OUTRAS RECEITAS OPERACIONAIS', nivel: 0, valor: null });
    outrasRec = pushGrupoContas(itens, outras, { nivel: 1 });
  }

  const recFin = agregarPorReferencial(grupos.get('rec_fin') || [], base.contas);
  if (recFin.length) {
    itens.push({ tipo: 'grupo', descricao: 'RECEITAS FINANCEIRAS', nivel: 0, valor: null });
    receitaFin = pushGrupoContas(itens, recFin, { nivel: 1 });
  }

  const naoOp = agregarPorReferencial(grupos.get('desp_nao_op') || [], base.contas);
  if (naoOp.length) {
    itens.push({ tipo: 'grupo', descricao: 'DESPESAS NÃO OPERACIONAIS', nivel: 0, valor: null });
    totalNaoOp = pushGrupoContas(itens, naoOp, { nivel: 1, sinal: -1 });
  }

  const resultadoOp = round2(lucroBruto - totalDespesas + outrasRec + receitaFin - totalNaoOp);
  itens.push({
    tipo: 'subtotal',
    descricao: '= RESULTADO OPERACIONAL',
    nivel: 0,
    valor: resultadoOp,
    destaque: true,
  });

  const provisao = agregarPorReferencial(grupos.get('provisao_ir') || [], base.contas);
  if (provisao.length) {
    itens.push({ tipo: 'grupo', descricao: '(-) PROVISÃO PARA IR E CSLL', nivel: 0, valor: null });
    totalProvisao = pushGrupoContas(itens, provisao, { nivel: 1, sinal: -1 });
  }

  const resultadoLiq = round2(resultadoOp - totalProvisao);

  if (!linhasConta.length) {
    itens.push({
      tipo: 'info',
      descricao: 'Nenhuma receita ou despesa no período — importe faturamento e extrato.',
      nivel: 0,
      valor: null,
    });
  }

  itens.push({
    tipo: 'total',
    descricao: resultadoLiq >= 0 ? 'LUCRO DO EXERCÍCIO' : 'PREJUÍZO DO EXERCÍCIO',
    nivel: 0,
    valor: resultadoLiq,
    destaque: true,
  });

  return {
    periodo: base.periodo,
    empresa: {
      razaoSocial: base.empresa.razao_social,
      cnpj: base.empresa.cnpj,
    },
    formato,
    linhas: itens,
    resultado: round2(resultadoOp),
    totais: {
      receitaBruta: round2(receitaBruta),
      totalDeducoes: round2(totalDeducoes),
      totalCustos: round2(totalCustos),
      lucroBruto,
      totalDespesas: round2(totalDespesas),
      outrasReceitas: round2(outrasRec),
      receitaFinanceira: round2(receitaFin),
      totalNaoOperacional: round2(totalNaoOp),
      totalProvisao: round2(totalProvisao),
      resultadoOperacional: round2(resultadoOp),
      resultadoLiquido: round2(resultadoLiq),
    },
  };
}

async function razaoGeral(userId, empresaId, periodoQuery, { contaCodigo, limite = 5000 } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const periodo = parsePeriodoRelatorio(periodoQuery);
  let aberturaSql = `
    SELECT epc.codigo, TRIM(epc.tipo) AS tipo,
           COALESCE(SUM(lp.debito), 0)::numeric AS debito,
           COALESCE(SUM(lp.credito), 0)::numeric AS credito
    FROM lancamento_partida lp
    JOIN lancamento l ON l.id = lp.lancamento_id
    JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
    WHERE l.empresa_id = $1 AND l.competencia < $2`;
  const aberturaParams = [empresaId, periodo.compIni];
  if (contaCodigo) {
    aberturaParams.push(contaCodigo);
    aberturaSql += ` AND epc.codigo = $${aberturaParams.length}`;
  }
  aberturaSql += ' GROUP BY epc.codigo, TRIM(epc.tipo)';
  const aberturaRows = await pool.query(aberturaSql, aberturaParams);
  const saldoInicialPorConta = new Map(aberturaRows.rows.map((row) => {
    const debito = Number(row.debito || 0);
    const credito = Number(row.credito || 0);
    const tipo = String(row.tipo || '').trim();
    const saldo = tipo === 'P' || tipo === 'PL' || tipo === 'R'
      ? round2(credito - debito)
      : round2(debito - credito);
    return [row.codigo, saldo];
  }));

  let sql = `
    SELECT l.id AS lancamento_id, l.origem, l.origem_id,
           l.data, l.historico, l.descricao_simples, l.documento, l.competencia,
           lp.debito, lp.credito,
           epc.codigo, epc.descricao, TRIM(epc.tipo) AS tipo
    FROM lancamento_partida lp
    JOIN lancamento l ON l.id = lp.lancamento_id
    JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
    WHERE l.empresa_id = $1
      AND l.competencia >= $2 AND l.competencia <= $3`;
  const params = [empresaId, periodo.compIni, periodo.compFim];

  if (contaCodigo) {
    params.push(contaCodigo);
    sql += ` AND epc.codigo = $${params.length}`;
  }
  sql += ` ORDER BY epc.codigo, l.data, l.id LIMIT $${params.length + 1}`;
  params.push(Math.min(Number(limite) || 5000, 20000));

  const r = await pool.query(sql, params);

  // Procedência de cada linha do razão, pela mesma fonte da tela de
  // Lançamentos (#900): um lote de consultas, nunca uma por movimento.
  const procedencias = await lancamentoOrigem.mapaDeProcedencia(
    empresaId,
    [...new Map(r.rows.map((row) => [
      Number(row.lancamento_id),
      { id: Number(row.lancamento_id), origem: row.origem, origemId: row.origem_id },
    ])).values()]
  );

  const saldoPorConta = new Map(saldoInicialPorConta);
  const movimentos = r.rows.map((row) => {
    const key = row.codigo;
    const ant = saldoPorConta.get(key) || 0;
    const deb = Number(row.debito);
    const cred = Number(row.credito);
    const tipo = String(row.tipo || '').trim();
    let saldo;
    if (tipo === 'P' || tipo === 'PL' || tipo === 'R') {
      saldo = round2(ant + cred - deb);
    } else {
      saldo = round2(ant + deb - cred);
    }
    saldoPorConta.set(key, saldo);
    const sat = formatSaldoDom(tipo || 'A', saldo);
    return {
      lancamentoId: Number(row.lancamento_id),
      procedencia: procedencias.get(Number(row.lancamento_id)) || null,
      data: row.data,
      historico: row.descricao_simples || row.historico,
      historicoTecnico: row.historico,
      documento: row.documento,
      competencia: row.competencia,
      contaCodigo: row.codigo,
      contaDescricao: row.descricao,
      tipo,
      debito: deb,
      credito: cred,
      saldo,
      saldoFmt: sat.texto,
      saldoNatureza: sat.natureza,
    };
  });

  const contasMap = new Map();
  for (const m of movimentos) {
    if (!contasMap.has(m.contaCodigo)) {
      contasMap.set(m.contaCodigo, {
        codigo: m.contaCodigo,
        classificacao: m.contaCodigo,
        descricao: m.contaDescricao,
        tipo: m.tipo,
        saldoAnterior: saldoInicialPorConta.get(m.contaCodigo) || 0,
        movimentos: [],
        debito: 0,
        credito: 0,
      });
    }
    const c = contasMap.get(m.contaCodigo);
    c.movimentos.push(m);
    c.debito = round2(c.debito + m.debito);
    c.credito = round2(c.credito + m.credito);
  }
  const contas = [...contasMap.values()].map((c) => {
    const ultimo = c.movimentos[c.movimentos.length - 1];
    return {
      ...c,
      saldo: ultimo ? ultimo.saldo : 0,
      saldoFmt: ultimo ? ultimo.saldoFmt : '0,00',
      saldoAnteriorFmt: formatSaldoDom(c.tipo || 'A', c.saldoAnterior || 0).texto,
    };
  });

  return {
    periodo,
    empresa: { razaoSocial: empresa.razao_social, cnpj: empresa.cnpj },
    formato: String(periodoQuery?.formato || 'entidade'),
    contaCodigo: contaCodigo || null,
    movimentos,
    contas,
  };
}

module.exports = {
  balanceteHierarquico,
  balancoPatrimonial,
  dreHierarquica,
  razaoGeral,
  parsePeriodoRelatorio,
  formatSaldoDom,
  montarResumoBalancete,
};
