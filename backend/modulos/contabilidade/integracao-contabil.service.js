/**
 * Fachada — integração contábil por regime.
 *
 * Passo 1 Faturamento: só receita (SN e LP).
 * Passo 2 Fiscal:      SN → DAS (integracao-fiscal-simples.js)
 *                      LP → apuração/MIT (integracao-fiscal-lucro-presumido.js)
 * Passo 3 Pró-labore:  comum aos dois regimes.
 */
const { pool } = require('../../config/database');
const { isLucroPresumido, isSimplesNacional } = require('../../utils/regimeTributario');
const { assertEmpresa, competenciaParam, round2 } = require('./contabilidade.helpers');
const lancamentoService = require('./lancamento.service');
const extratoService = require('./extrato.service');
const conciliacaoService = require('./conciliacao.service');
const {
  importarPeriodo,
  ultimoDiaCompetencia,
  mapContas,
  notaDoBanco,
  partidasProvisaoProlabore,
} = require('./integracao/integracao.helpers');
const { importarFaturamento } = require('./integracao/integracao-faturamento');
const { importarEntradas } = require('./integracao/integracao-entradas');
const {
  importarDasEstimado,
  importarProlaboreEstimado,
  memoriaDasEstimado,
  memoriasDasEstimadoAno,
  salarioMinimo,
} = require('./integracao/integracao-estimativas');
const { buscarDasBases } = require('./integracao/integracao-das-base');
const { importarDas: importarDasEntregue } = require('./integracao/integracao-fiscal-simples');
const { importarMit: importarMitEntregue, resolverImpostosLp, resumoImpostosLp } = require('./integracao/integracao-fiscal-lucro-presumido');
const {
  normalizarFonteNota,
  sqlNotasComFonte,
  resumoPorFonte,
} = require('./integracao/integracao-fontes');
const { importarAuditoria: importarAuditoriaEntregue, prolaboresDocumentados, lerParcelamentosValidados } = require('./integracao/integracao-auditoria');
const { emSimulacao } = require('../../nucleo/ambiente/simulacao');

/**
 * A contabilidade é a mesma nos dois ambientes (dado real). Guias, MIT e
 * documentos da Auditoria feitos no Ambiente Simulado são fictícios e por isso
 * não viram lançamento: o passo é pulado e explicado.
 */
const PULADO_SIMULADO = Object.freeze({
  gerados: 0, corrigidos: 0, ignorados: 0, pulado: true,
  motivo: 'Ambiente Simulado: guias e entregas simuladas não entram na contabilidade.',
});
function somenteProducao(fn) {
  return (...args) => (emSimulacao() ? Promise.resolve({ ...PULADO_SIMULADO }) : fn(...args));
}
const importarDas = somenteProducao(importarDasEntregue);
const importarMit = somenteProducao(importarMitEntregue);
const importarAuditoria = somenteProducao(importarAuditoriaEntregue);
const patronalDocumentado = require('./integracao/patronal-esocial-documentado');
const despesaFixaService = require('./despesa-fixa.service');
const {
  importarProlaboreConfigurado,
  listarProlaboresConfigurados,
  resumirProlaboresConfigurados,
} = require('./integracao/integracao-prolabore-configurado');

async function resumoFontesNotas(empresaId, periodo, sentido, { anoInteiro = false } = {}) {
  const [rows, lancados] = await Promise.all([
    pool.query(
      sqlNotasComFonte({ periodoAno: anoInteiro }),
      [empresaId, anoInteiro ? `${periodo}%` : periodo, sentido]
    ),
    pool.query(
      `SELECT origem_id FROM lancamento
       WHERE empresa_id=$1
         AND ${anoInteiro ? 'competencia LIKE $2' : 'competencia = $2'}
         AND origem=$3 AND COALESCE(status, 'ativo') <> 'estornado'`,
      [empresaId, anoInteiro ? `${periodo}%` : periodo, sentido === 'emitida' ? 'faturamento' : 'notas_entrada']
    ),
  ]);
  const idsNoRazao = new Set(lancados.rows.map((row) => Number(row.origem_id)));
  return resumoPorFonte(rows.rows.map(notaDoBanco), idsNoRazao);
}

async function statusIntegracao(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  if (!comp) return null;
  const anoStr = String(ano);
  const regime = empresa.regime_tributario;
  const lp = isLucroPresumido(regime);
  const sn = isSimplesNacional(regime);

  const [notas, pgdas, apuracao, prolabore, lancFat, lancFiscal, notasAno, prolaboreAno, pgdasAno, apuracaoAno, lancFiscalAno, lancFatAno, entradas, lancEntradas, entradasAno, lancEntradasAno, estimadosMes, estimadosAno] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(valor_servico),0)::numeric AS total
       FROM empresa_faturamento_notas
       WHERE empresa_id = $1 AND competencia = $2 AND sentido = 'emitida' AND COALESCE(situacao,'ativa') = 'ativa'`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT id, total_devido, sem_movimento, transmitido_em
       FROM empresa_pgdas_transmissao
       WHERE empresa_id = $1 AND competencia = $2
       ORDER BY transmitido_em DESC LIMIT 1`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT id, competencia, receita_mes, resultado, mit_json, transmitido_em
       FROM empresa_apuracao_lp WHERE empresa_id = $1 AND competencia = $2`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(valor),0)::numeric AS total
       FROM empresa_prolabore_mensal
       WHERE empresa_id = $1 AND competencia = $2 AND COALESCE(valor,0) > 0`,
      [empresaId, `${comp.slice(0, 4)}-${comp.slice(4, 6)}`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id = $1 AND competencia = $2 AND origem = 'faturamento' AND COALESCE(status,'ativo') <> 'estornado'`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id = $1 AND competencia = $2
         AND (origem IN ('pgdas','das_guia_manual','apuracao_lp') OR origem LIKE 'apuracao_lp_%') AND COALESCE(status,'ativo') <> 'estornado'`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(valor_servico),0)::numeric AS total
       FROM empresa_faturamento_notas
       WHERE empresa_id = $1 AND competencia LIKE $2 AND sentido = 'emitida' AND COALESCE(situacao,'ativa') = 'ativa'`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(valor),0)::numeric AS total
       FROM empresa_prolabore_mensal
       WHERE empresa_id = $1 AND competencia LIKE $2 AND COALESCE(valor,0) > 0`,
      [empresaId, `${anoStr}-%`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM empresa_pgdas_transmissao
       WHERE empresa_id = $1 AND competencia LIKE $2 AND COALESCE(sem_movimento, false) = false`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT id, competencia, resultado, mit_json FROM empresa_apuracao_lp
       WHERE empresa_id = $1 AND competencia LIKE $2`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id = $1 AND competencia LIKE $2
         AND (origem IN ('pgdas','das_guia_manual','apuracao_lp') OR origem LIKE 'apuracao_lp_%') AND COALESCE(status,'ativo') <> 'estornado'`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id = $1 AND competencia LIKE $2 AND origem = 'faturamento' AND COALESCE(status,'ativo') <> 'estornado'`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(valor_servico),0)::numeric AS total
       FROM empresa_faturamento_notas
       WHERE empresa_id = $1 AND competencia = $2 AND sentido = 'tomada' AND COALESCE(situacao,'ativa') = 'ativa'`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id = $1 AND competencia = $2 AND origem = 'notas_entrada' AND COALESCE(status,'ativo') <> 'estornado'`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(valor_servico),0)::numeric AS total
       FROM empresa_faturamento_notas
       WHERE empresa_id = $1 AND competencia LIKE $2 AND sentido = 'tomada' AND COALESCE(situacao,'ativa') = 'ativa'`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id = $1 AND competencia LIKE $2 AND origem = 'notas_entrada' AND COALESCE(status,'ativo') <> 'estornado'`,
      [empresaId, `${anoStr}%`]
    ),
    pool.query(
      `SELECT origem, COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id=$1 AND competencia=$2
         AND (origem IN ('das_estimado','pgdas','das_guia_manual','prolabore_estimado','prolabore_configurado','prolabore') OR origem LIKE 'apuracao_lp_%')
         AND COALESCE(status, 'ativo') <> 'estornado'
       GROUP BY origem`,
      [empresaId, comp]
    ),
    pool.query(
      `SELECT origem, COUNT(*)::int AS n FROM lancamento
       WHERE empresa_id=$1 AND competencia LIKE $2
         AND (origem IN ('das_estimado','pgdas','das_guia_manual','prolabore_estimado','prolabore_configurado','prolabore') OR origem LIKE 'apuracao_lp_%')
         AND COALESCE(status, 'ativo') <> 'estornado'
       GROUP BY origem`,
      [empresaId, `${anoStr}%`]
    ),
  ]);

  const estimadoMes = Object.fromEntries(estimadosMes.rows.map((r) => [r.origem, r.n]));
  const estimadoAno = Object.fromEntries(estimadosAno.rows.map((r) => [r.origem, r.n]));
  const [dasBases, memoriaDas, memoriasDasAno, prolaboresDocs, parcelamentos] = await Promise.all([
    buscarDasBases(empresaId, comp),
    memoriaDasEstimado(empresaId, ano, mes),
    sn
      ? memoriasDasEstimadoAno(empresaId, ano)
      : Promise.resolve([]),
    prolaboresDocumentados(empresaId, comp),
    lerParcelamentosValidados(userId, empresaId, ano, mes),
  ]);
  const prolaboresValidos = prolaboresDocs.filter((row) => row.evidencia_tipo);
  const prolaboresConfigurados = await listarProlaboresConfigurados(empresaId);
  const prolaboreConfiguradoMes = resumirProlaboresConfigurados(prolaboresConfigurados, comp);
  const configuradosPorMes = Array.from({ length: 12 }, (_, i) => resumirProlaboresConfigurados(
    prolaboresConfigurados,
    `${anoStr}${String(i + 1).padStart(2, '0')}`,
    { ignorarFuturo: true }
  ));
  const prolaboreConfiguradoAno = {
    registros: configuradosPorMes.reduce((total, item) => total + item.registros, 0),
    valor: configuradosPorMes.reduce((total, item) => round2(total + item.valor), 0),
    competencias: configuradosPorMes.filter((item) => item.disponivel).length,
    competenciasLancadas: estimadoAno.prolabore_configurado || 0,
    lancamentosGerados: estimadoAno.prolabore_configurado || 0,
  };
  const prolaboresDoAno = (await Promise.all(Array.from({ length: 12 }, (_, i) =>
    prolaboresDocumentados(empresaId, `${anoStr}${String(i + 1).padStart(2, '0')}`)
  ))).flat();
  const prolaboresValidosAno = prolaboresDoAno.filter((row) => row.evidencia_tipo);
  const patronaisAno = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    patronalDocumentado.buscar(pool, empresaId, `${anoStr}${String(i + 1).padStart(2, '0')}`)));
  const lancPatronais = await pool.query(`SELECT l.origem_id,l.competencia,l.documento,
      COALESCE(SUM(p.debito),0)::numeric AS valor FROM lancamento l
      JOIN lancamento_partida p ON p.lancamento_id=l.id
      WHERE l.empresa_id=$1 AND l.competencia LIKE $2 AND l.origem=$3
      AND COALESCE(l.status,'ativo') <> 'estornado' GROUP BY l.id`,
    [empresaId, `${anoStr}%`, patronalDocumentado.ORIGEM]);
  const composicaoFolha = patronaisAno.map((fonte, i) => {
    const competencia = `${anoStr}${String(i + 1).padStart(2, '0')}`;
    const docs = prolaboresValidosAno.filter(r => String(r.competencia).replace('-', '') === competencia);
    const detalhado = docs.length > 0 && docs.every(r => r.evidencia_tipo === 'xml_s1200_aceito');
    const lancados = lancPatronais.rows.filter(l => l.competencia === competencia && l.origem_id === fonte.origemId);
    return { competencia, documentos: docs.length,
      bruto: docs.length ? docs.reduce((s, r) => round2(s + Number(r.valor)), 0) : null,
      inssRetido: detalhado ? docs.reduce((s, r) => round2(s + r.inss_socio), 0) : null,
      liquido: detalhado ? docs.reduce((s, r) => round2(s + r.liquido), 0) : null,
      patronal: { ...fonte, lancado: fonte.documentado && (fonte.valor === 0 ? lancados.length === 0
        : lancados.length === 1 && Number(lancados[0].valor) === fonte.valor && lancados[0].documento === fonte.recibo) },
    };
  });
  const resumirDas = (base) => base ? {
    disponivel: Number(base.valor || 0) > 0 || !!base.semMovimento,
    valor: Number(base.valor || 0),
    documentoId: base.id,
    origem: base.tipo,
    numeroDocumento: base.numeroDocumento || null,
    semMovimento: !!base.semMovimento,
  } : null;
  const dasBase = dasBases.pgdas || dasBases.guiaManual;

  const memoriaDasAno = memoriasDasAno.reduce((resumo, memoria) => {
    const documentos = Number(memoria.documentosConsiderados || 0);
    resumo.documentos += documentos;
    resumo.valor = round2(resumo.valor + Number(memoria.dasEstimado || 0));
    resumo.receita = round2(resumo.receita + Number(memoria.receita || 0));
    if (documentos > 0 || Number(memoria.dasEstimado || 0) > 0) resumo.competencias += 1;
    return resumo;
  }, { documentos: 0, valor: 0, receita: 0, competencias: 0 });
  const apuracaoRow = apuracao.rows[0] || null;
  const lancamentosLp = lp ? await pool.query(
    `SELECT l.origem, l.origem_id, l.competencia, SUM(p.debito)::numeric AS valor
     FROM lancamento l JOIN lancamento_partida p ON p.lancamento_id=l.id
     WHERE l.empresa_id=$1 AND l.competencia LIKE $2
       AND (l.origem LIKE 'apuracao_lp_%' OR l.origem IN ('apuracao_lp','faturamento_pis','faturamento_cofins','faturamento_iss'))
       AND COALESCE(l.status,'ativo') <> 'estornado'
     GROUP BY l.id, l.origem, l.origem_id, l.competencia`,
    [empresaId, `${anoStr}%`]
  ) : { rows: [] };
  const resumirApuracao = (row) => resumoImpostosLp(resolverImpostosLp(row).impostos, row.competencia)
    .map((item) => ({ ...item, competencia: row.competencia,
      lancado: !lancamentosLp.rows.some((l) => l.competencia === row.competencia
        && ['apuracao_lp','faturamento_pis','faturamento_cofins','faturamento_iss'].includes(l.origem))
        && lancamentosLp.rows.filter((l) => l.origem === item.origem && l.competencia === row.competencia).length === 1
        && lancamentosLp.rows.some((l) => l.origem === item.origem
        && String(l.origem_id) === String(row.id) && l.competencia === row.competencia
        && round2(Number(l.valor)) === round2(Number(item.valor))),
    }));
  const impostosLpResumo = lp && apuracaoRow ? resumirApuracao(apuracaoRow) : [];
  const impostosLpAno = lp ? apuracaoAno.rows.flatMap(resumirApuracao)
    .sort((a, b) => a.competencia.localeCompare(b.competencia) || a.imposto.localeCompare(b.imposto)) : [];

  const [fontesSaidas, fontesEntradas, fontesSaidasAno, fontesEntradasAno, despesasFixas] = await Promise.all([
    resumoFontesNotas(empresaId, comp, 'emitida'),
    resumoFontesNotas(empresaId, comp, 'tomada'),
    resumoFontesNotas(empresaId, anoStr, 'emitida', { anoInteiro: true }),
    resumoFontesNotas(empresaId, anoStr, 'tomada', { anoInteiro: true }),
    despesaFixaService.status(userId, empresaId, ano, mes),
  ]);

  return {
    competencia: comp,
    mesSelecionado: Number(mes),
    regime: regime,
    regimeLabel: lp ? 'Lucro Presumido' : sn ? 'Simples Nacional' : regime,
    anoInteiro: {
      faturamento: {
        notas: notasAno.rows[0]?.n || 0,
        total: Number(notasAno.rows[0]?.total || 0),
        lancamentosGerados: lancFatAno.rows[0]?.n || 0,
        fontes: fontesSaidasAno,
      },
      entradas: {
        notas: entradasAno.rows[0]?.n || 0,
        total: Number(entradasAno.rows[0]?.total || 0),
        lancamentosGerados: lancEntradasAno.rows[0]?.n || 0,
        fontes: fontesEntradasAno,
      },
      fiscal: {
        tipo: lp ? 'mit' : sn ? 'das' : 'nenhum',
        impostosResumo: impostosLpAno,
        competencias: lp
          ? apuracaoAno.rows.length
          : Math.max(pgdasAno.rows[0]?.n || 0, memoriaDasAno.competencias),
        lancamentosGerados: lancFiscalAno.rows[0]?.n || 0,
        estimativaDas: {
          documentos: memoriaDasAno.documentos,
          valor: memoriaDasAno.valor,
          receita: memoriaDasAno.receita,
          competencias: memoriaDasAno.competencias,
          competenciasLancadas: estimadoAno.das_estimado || 0,
          lancamentosGerados: estimadoAno.das_estimado || 0,
        },
        lancamentosPorOrigem: {
          pgdas: estimadoAno.pgdas || 0,
          guiaManual: estimadoAno.das_guia_manual || 0,
          ...estimadoAno,
        },
      },
      prolabore: {
        composicao: composicaoFolha.filter(r => r.documentos > 0 || r.patronal.documentado),
        registros: prolaboresDoAno.length,
        documentosValidos: prolaboresValidosAno.length,
        semDocumentoConfiavel: prolaboresDoAno.length - prolaboresValidosAno.length,
        valor: prolaboresValidosAno.reduce((total, row) => round2(total + Number(row.valor || 0)), 0),
        lancamentosGerados: estimadoAno.prolabore || 0,
        estimados: estimadoAno.prolabore_estimado || 0,
      },
      prolaboreConfigurado: prolaboreConfiguradoAno,
      estimativas: { das: estimadoAno.das_estimado || 0, prolabore: estimadoAno.prolabore_estimado || 0 },
      despesasFixas: despesasFixas?.anual || { itens: [], documentos: 0, valor: 0, lancados: 0 },
    },
    faturamento: {
      notas: notas.rows[0]?.n || 0,
      total: Number(notas.rows[0]?.total || 0),
      lancamentosGerados: lancFat.rows[0]?.n || 0,
      disponivel: (notas.rows[0]?.n || 0) > 0,
      fontes: fontesSaidas,
    },
    entradas: {
      notas: entradas.rows[0]?.n || 0,
      total: Number(entradas.rows[0]?.total || 0),
      lancamentosGerados: lancEntradas.rows[0]?.n || 0,
      disponivel: (entradas.rows[0]?.n || 0) > 0,
      fontes: fontesEntradas,
    },
    fiscal: {
      tipo: lp ? 'mit' : sn ? 'das' : 'nenhum',
      pgdas: pgdas.rows[0] || null,
      apuracaoLp: apuracaoRow,
      impostosResumo: impostosLpResumo,
      lancamentosGerados: lancFiscal.rows[0]?.n || 0,
      dasBase: resumirDas(dasBase),
      pgdasBase: resumirDas(dasBases.pgdas),
      guiaManual: resumirDas(dasBases.guiaManual),
      estimativaDas: {
        documentos: Number(memoriaDas.documentosConsiderados || 0),
        valor: Number(memoriaDas.dasEstimado || 0),
        receita: Number(memoriaDas.receita || 0),
        lancamentosGerados: estimadoMes.das_estimado || 0,
      },
      lancamentosPorOrigem: {
        pgdas: estimadoMes.pgdas || 0,
        guiaManual: estimadoMes.das_guia_manual || 0,
        ...estimadoMes,
      },
      parcelamentos,
      disponivel: lp
        ? !!apuracaoRow && impostosLpResumo.length > 0
        : sn
          ? !!pgdas.rows[0] && !pgdas.rows[0].sem_movimento
          : false,
    },
    prolabore: {
      registros: prolabore.rows[0]?.n || 0,
      total: Number(prolabore.rows[0]?.total || 0),
      disponivel: (prolabore.rows[0]?.n || 0) > 0,
      estimados: estimadoMes.prolabore_estimado || 0,
      estimativa: {
        valor: Number(salarioMinimo(Number(ano), Number(mes)) || 0),
        lancamentosGerados: estimadoMes.prolabore_estimado || 0,
      },
      configurado: {
        ...prolaboreConfiguradoMes,
        lancamentosGerados: estimadoMes.prolabore_configurado || 0,
      },
      documentado: {
        composicao: composicaoFolha.filter(r => r.competencia === comp),
        registros: prolaboresDocs.length,
        documentosValidos: prolaboresValidos.length,
        semDocumentoConfiavel: prolaboresDocs.length - prolaboresValidos.length,
        valor: prolaboresValidos.reduce((total, row) => round2(total + Number(row.valor || 0)), 0),
        lancamentosGerados: estimadoMes.prolabore || 0,
      },
    },
    estimativas: { das: estimadoMes.das_estimado || 0, prolabore: estimadoMes.prolabore_estimado || 0 },
    despesasFixas: despesasFixas?.mensal || { itens: [], documentos: 0, valor: 0, lancados: 0 },
  };
}

async function importarNotasPorFonte(userId, empresaId, ano, mes, sentido, fonte) {
  const fonteNorm = normalizarFonteNota(fonte);
  const importar = sentido === 'emitida' ? importarFaturamento : importarEntradas;
  if (!['emitida', 'tomada'].includes(sentido)) {
    const err = new Error('Sentido inválido. Use emitida ou tomada.');
    err.status = 400;
    throw err;
  }
  return importarPeriodo(
    (uid, empId, a, m) => importar(uid, empId, a, m, { fonte: fonteNorm }),
    userId,
    empresaId,
    ano,
    mes
  );
}

async function importarAuditoriaPeriodo(userId, empresaId, ano, mes, fonte) {
  return importarPeriodo(
    (uid, empId, a, m) => importarAuditoria(uid, empId, a, m, fonte),
    userId,
    empresaId,
    ano,
    mes
  );
}

const PASSOS_DOCUMENTAIS = Object.freeze([
  { passo: 'entradas', rotulo: 'Todas as entradas' },
  { passo: 'saidas', rotulo: 'Todas as saídas' },
  { passo: 'auditoria', rotulo: 'Auditoria documental' },
]);

async function executarFluxoDocumental(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const etapas = [];
  etapas.push({
    passo: 'entradas',
    ...(await importarNotasPorFonte(userId, empresaId, ano, mes, 'tomada', 'todas')),
  });
  etapas.push({
    passo: 'saidas',
    ...(await importarNotasPorFonte(userId, empresaId, ano, mes, 'emitida', 'todas')),
  });
  etapas.push({
    passo: 'auditoria',
    ...(await importarAuditoriaPeriodo(userId, empresaId, ano, mes, 'completa')),
  });
  return {
    periodo: mes === 'todos' ? 'ano' : 'mes',
    competencia: mes === 'todos' ? String(ano) : competenciaParam(ano, mes),
    etapas,
    gerados: etapas.reduce((s, etapa) => s + Number(etapa.gerados || 0), 0),
    corrigidos: etapas.reduce((s, etapa) => s + Number(etapa.corrigidos || 0), 0),
  };
}

async function importarFiscal(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (isLucroPresumido(empresa.regime_tributario)) {
    return { tipo: 'mit', ...(await importarMit(userId, empresaId, ano, mes)) };
  }
  if (isSimplesNacional(empresa.regime_tributario)) {
    return { tipo: 'das', ...(await importarDas(userId, empresaId, ano, mes)) };
  }
  return { tipo: 'nenhum', motivo: 'Regime sem integração fiscal automática configurada.' };
}

async function importarProlabore(userId, empresaId, ano, mes) {
  if (emSimulacao()) return { ...PULADO_SIMULADO };
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  const compPl = `${comp.slice(0, 4)}-${comp.slice(4, 6)}`;

  const rows = await pool.query(
    `SELECT pl.*, s.nome AS socio_nome
     FROM empresa_prolabore_mensal pl
     JOIN empresa_socios s ON s.id = pl.socio_id
     WHERE pl.empresa_id = $1 AND pl.competencia = $2 AND COALESCE(pl.valor,0) > 0`,
    [empresaId, compPl]
  );

  const client = await pool.connect();
  let gerados = 0;
  let corrigidos = 0;
  let ignorados = 0;
  try {
    await client.query('BEGIN');
    const contas = await mapContas(empresaId, client);

    for (const row of rows.rows) {
      const valor = round2(row.valor);
      const sync = await lancamentoService.sincronizarIntegracao(client, {
        empresaId,
        userId,
        data: ultimoDiaCompetencia(comp),
        historico: `Pró-labore ${row.socio_nome || 'sócio'} — ${compPl}`,
        documento: null,
        origem: 'prolabore',
        origemId: row.id,
        partidas: partidasProvisaoProlabore(contas, valor),
      });
      if (sync.criado) gerados += 1;
      else if (sync.atualizado) corrigidos += 1;
      else ignorados += 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { competencia: compPl, registros: rows.rowCount, gerados, corrigidos, ignorados };
}

/**
 * Passos do fluxo, na ordem em que rodam. A tela usa isto para desenhar a
 * lista inteira antes de começar — o contador vê o que falta, não só o que já
 * passou. Fonte única: mexeu aqui, a tela acompanha.
 */
const PASSOS_FLUXO = Object.freeze([
  { passo: 'faturamento', rotulo: 'Notas emitidas' },
  { passo: 'entradas', rotulo: 'Notas tomadas' },
  { passo: 'fiscal', rotulo: 'Impostos' },
  { passo: 'prolabore', rotulo: 'Pró-labore' },
  { passo: 'extrato_classificar', rotulo: 'Classificar extrato' },
  { passo: 'extrato_lancar', rotulo: 'Lançar extrato' },
  { passo: 'conciliacao', rotulo: 'Conciliação' },
]);

/**
 * Executa o fluxo contábil do período.
 *
 * @param {object} [opcoes]
 * @param {(evento: object) => void|Promise<void>} [opcoes.onPasso] Chamado ao
 *   fim de cada passo, com `{ passo, rotulo, indice, total, resultado }`. E o
 *   que alimenta a barra de progresso; sem ele o comportamento é o de sempre.
 */
async function executarFluxoCompleto(userId, empresaId, ano, mes, { onPasso } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const resultado = {
    periodo: mes === 'todos' ? 'ano' : 'mes',
    competencia: mes === 'todos' ? String(ano) : competenciaParam(ano, mes),
    etapas: [],
  };

  const execucoes = {
    faturamento: () => importarPeriodo(importarFaturamento, userId, empresaId, ano, mes),
    entradas: () => importarPeriodo(importarEntradas, userId, empresaId, ano, mes),
    fiscal: () => importarPeriodo(importarFiscal, userId, empresaId, ano, mes),
    prolabore: () => importarPeriodo(importarProlaboreConfigurado, userId, empresaId, ano, mes),
    extrato_classificar: () => extratoService.classificarLote(userId, empresaId, { ano }),
    extrato_lancar: () => extratoService.gerarLancamentos(userId, empresaId, { ano }),
    conciliacao: () => conciliacaoService.conciliarAutomatico(userId, empresaId, { ano, mes }),
  };

  for (const [indice, { passo, rotulo }] of PASSOS_FLUXO.entries()) {
    const etapa = { passo, ...(await execucoes[passo]()) };
    resultado.etapas.push(etapa);
    if (onPasso) {
      await onPasso({
        passo,
        rotulo,
        indice: indice + 1,
        total: PASSOS_FLUXO.length,
        resultado: etapa,
      });
    }
  }

  resultado.status = await statusIntegracao(
    userId,
    empresaId,
    ano,
    mes === 'todos' ? 12 : mes
  );
  return resultado;
}

module.exports = {
  PASSOS_FLUXO,
  PASSOS_DOCUMENTAIS,
  statusIntegracao,
  importarFaturamento: (userId, empresaId, ano, mes) => importarPeriodo(importarFaturamento, userId, empresaId, ano, mes),
  importarEntradas: (userId, empresaId, ano, mes) => importarPeriodo(importarEntradas, userId, empresaId, ano, mes),
  importarDasEstimado: (userId, empresaId, ano, mes) => importarPeriodo(importarDasEstimado, userId, empresaId, ano, mes),
  importarProlaboreEstimado: (userId, empresaId, ano, mes) => importarPeriodo(importarProlaboreEstimado, userId, empresaId, ano, mes),
  importarProlaboreConfigurado: (userId, empresaId, ano, mes) => importarPeriodo(importarProlaboreConfigurado, userId, empresaId, ano, mes),
  importarDas,
  importarMit,
  importarFiscal: (userId, empresaId, ano, mes) => importarPeriodo(importarFiscal, userId, empresaId, ano, mes),
  importarProlabore: (userId, empresaId, ano, mes) => importarPeriodo(importarProlabore, userId, empresaId, ano, mes),
  importarNotasPorFonte,
  importarAuditoriaPeriodo,
  executarFluxoDocumental,
  executarFluxoCompleto,
  cadastrarDespesaFixa: despesaFixaService.cadastrar,
  provisionarDespesaFixa: despesaFixaService.provisionar,
};
