const { pool } = require('../../config/database');
const { assertEmpresa, round2 } = require('./contabilidade.helpers');
const { notaDoBanco } = require('./integracao/integracao.helpers');
const { montarFatoContabil } = require('./integracao/integracao-faturamento');
const { SPED_REF } = require('./sped-referencial.constants');

function diagnosticarItens(notas = []) {
  const faltas = [];
  let documentosMercadoria = 0;
  let itens = 0;
  for (const nota of notas) {
    const origem = String(nota.origem || nota.dados_parseados?.layoutDetectado || '').toLowerCase();
    if (!['nfe', 'nfce', 'sat'].includes(origem)) continue;
    documentosMercadoria += 1;
    const lista = Array.isArray(nota.dados_parseados?.itens) ? nota.dados_parseados.itens : [];
    if (!lista.length) faltas.push({ notaId: nota.id, documento: nota.numero_nfse, motivo: 'itens_ausentes' });
    for (const [indice, item] of lista.entries()) {
      itens += 1;
      const ausentes = [];
      if (!item.cProd && !item.gtin && !item.xProd) ausentes.push('identidade');
      if (!(Number(item.qCom ?? item.qTrib) > 0)) ausentes.push('quantidade');
      if (!item.uCom && !item.uTrib) ausentes.push('unidade');
      if (!(Number(item.vUnCom ?? item.vUnTrib) >= 0)) ausentes.push('valor_unitario');
      if (ausentes.length) {
        faltas.push({
          notaId: nota.id,
          documento: nota.numero_nfse,
          item: item.nItem || indice + 1,
          motivo: ausentes.join(','),
        });
      }
    }
  }
  return {
    documentosMercadoria,
    itens,
    faltas,
    coberturaCompleta: faltas.length === 0,
  };
}

function compararPartidas(esperadas = [], atuais = []) {
  const serializar = (lista) => JSON.stringify(lista.map((p) => ({
    contaId: Number(p.contaId ?? p.conta_id),
    debito: round2(p.debito || 0),
    credito: round2(p.credito || 0),
  })).sort((a, b) => a.contaId - b.contaId || a.debito - b.debito || a.credito - b.credito));
  return {
    iguais: serializar(esperadas) === serializar(atuais),
    esperadas,
    atuais,
  };
}

async function diagnosticar(userId, empresaId, { ano } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const params = [empresaId];
  let filtroNotas = '';
  let filtroExtrato = '';
  let filtroLancamento = '';
  if (ano) {
    params.push(`${Number(ano)}%`);
    filtroNotas = ' AND competencia LIKE $2';
    filtroExtrato = " AND TO_CHAR(data, 'YYYYMM') LIKE $2";
    filtroLancamento = ' AND competencia LIKE $2';
  }
  const [notasResult, extrato, abertura, perfil, partidas, lotes] = await Promise.all([
    pool.query(
      `SELECT * FROM empresa_faturamento_notas
       WHERE empresa_id = $1${filtroNotas}
       ORDER BY competencia, data_emissao, id`,
      params
    ),
    pool.query(
      `SELECT TO_CHAR(data, 'YYYYMM') AS competencia, status, COUNT(*)::int AS quantidade,
        SUM(CASE WHEN tipo = 'C' THEN valor ELSE -valor END) AS variacao
       FROM extrato_movimento WHERE empresa_id = $1${filtroExtrato}
       GROUP BY TO_CHAR(data, 'YYYYMM'), status ORDER BY competencia, status`,
      params
    ),
    pool.query(
      `SELECT * FROM contabil_implantacao
       WHERE empresa_id = $1 ORDER BY data_base DESC LIMIT 1`,
      [empresaId]
    ),
    pool.query('SELECT * FROM empresa_perfil_contabil WHERE empresa_id = $1', [empresaId]),
    pool.query(
      `SELECT l.id, l.origem, l.origem_id, l.competencia,
        SUM(lp.debito) AS debitos, SUM(lp.credito) AS creditos
       FROM lancamento l JOIN lancamento_partida lp ON lp.lancamento_id = l.id
       WHERE l.empresa_id = $1${filtroLancamento}
       GROUP BY l.id ORDER BY l.competencia, l.id`,
      params
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE l.lote_id IS NULL)::int AS sem_lote,
        COUNT(*) FILTER (WHERE l.status = 'rascunho')::int AS rascunhos
       FROM lancamento l WHERE l.empresa_id = $1${filtroLancamento}`,
      params
    ),
  ]);
  const notas = notasResult.rows.map(notaDoBanco);
  const coberturaPorMes = {};
  for (const nota of notas) {
    const comp = nota.competencia || 'sem_competencia';
    if (!coberturaPorMes[comp]) coberturaPorMes[comp] = { emitidas: 0, tomadas: 0, canceladas: 0 };
    if (nota.sentido === 'tomada') coberturaPorMes[comp].tomadas += 1;
    else coberturaPorMes[comp].emitidas += 1;
    if (nota.situacao !== 'ativa') coberturaPorMes[comp].canceladas += 1;
  }
  const desbalanceados = partidas.rows.filter(
    (row) => Math.abs(Number(row.debitos) - Number(row.creditos)) > 0.01
  );
  return {
    empresaId,
    numeroCalibracao: 'documental',
    modo: 'somente_leitura',
    perfil: perfil.rows[0] || null,
    abertura: abertura.rows[0] || null,
    qualidadeRelatorio: abertura.rows[0]?.status === 'implantada'
      ? 'balanco_final'
      : 'movimento_do_periodo',
    notas: {
      total: notas.length,
      coberturaPorMes,
      itens: diagnosticarItens(notas),
    },
    ofx: extrato.rows,
    partidas: {
      total: partidas.rowCount,
      desbalanceados,
    },
    auditoria: lotes.rows[0],
    bloqueios: [
      ...(!perfil.rowCount ? ['perfil_contabil_ausente'] : []),
      ...(abertura.rows[0]?.status !== 'implantada' ? ['saldo_abertura_nao_implantado'] : []),
      ...(desbalanceados.length ? ['partidas_desbalanceadas'] : []),
      ...(!diagnosticarItens(notas).coberturaCompleta ? ['itens_estoque_incompletos'] : []),
    ],
  };
}

async function simularCompetencia(userId, empresaId, competencia) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const notasResult = await pool.query(
    `SELECT * FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2 AND sentido = 'emitida'
     ORDER BY id`,
    [empresaId, competencia]
  );
  const contasResult = await pool.query(
    `SELECT DISTINCT ON (referencial_codigo) id, referencial_codigo
     FROM empresa_plano_conta
     WHERE empresa_id = $1 AND referencial_codigo = ANY($2::text[]) AND ativo = true
     ORDER BY referencial_codigo, id`,
    [
      empresaId,
      [
        SPED_REF.CLIENTES,
        SPED_REF.RECEITA_SERVICOS,
        SPED_REF.RECEITA_MERCADORIAS,
        SPED_REF.FORNECEDORES,
        SPED_REF.ESTOQUE_MERCADORIAS,
      ],
    ]
  );
  const porRef = new Map(contasResult.rows.map((row) => [row.referencial_codigo, row.id]));
  const contas = {
    clientes: porRef.get(SPED_REF.CLIENTES),
    receitaServicos: porRef.get(SPED_REF.RECEITA_SERVICOS),
    receitaMercadorias: porRef.get(SPED_REF.RECEITA_MERCADORIAS),
    fornecedores: porRef.get(SPED_REF.FORNECEDORES),
    estoqueMercadorias: porRef.get(SPED_REF.ESTOQUE_MERCADORIAS),
  };
  const contasAusentes = Object.entries(contas).filter(([, id]) => !id).map(([nome]) => nome);
  if (contasAusentes.length) {
    return {
      empresaId,
      competencia,
      modo: 'sombra',
      documentos: notasResult.rowCount,
      divergencias: [],
      bloqueios: [`contas_ausentes:${contasAusentes.join(',')}`],
      exigeVotoContador: true,
    };
  }
  const divergencias = [];
  for (const raw of notasResult.rows) {
    const nota = notaDoBanco(raw);
    const fato = montarFatoContabil(nota, contas);
    const atual = await pool.query(
      `SELECT lp.* FROM lancamento l
       JOIN lancamento_partida lp ON lp.lancamento_id = l.id
       WHERE l.empresa_id = $1 AND l.origem = 'faturamento'
         AND l.origem_id = $2 AND l.status <> 'estornado'
       ORDER BY lp.id`,
      [empresaId, String(nota.id)]
    );
    const comparacao = compararPartidas(fato?.partidas || [], atual.rows);
    if (!comparacao.iguais) {
      divergencias.push({
        notaId: nota.id,
        documento: nota.numero_nfse,
        ...comparacao,
      });
    }
  }
  return {
    empresaId,
    competencia,
    modo: 'sombra',
    documentos: notasResult.rowCount,
    divergencias,
    exigeVotoContador: divergencias.length > 0,
  };
}

module.exports = {
  diagnosticarItens,
  compararPartidas,
  diagnosticar,
  simularCompetencia,
};
