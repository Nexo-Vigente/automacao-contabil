/**
 * Relatórios contábeis — balancete cliente, balancete SPED (ECD), DRE.
 */
const { pool } = require('../../config/database');
const { assertEmpresa, competenciaParam } = require('./contabilidade.helpers');

function calcSaldo(tipo, debito, credito) {
  let saldo = debito - credito;
  if (tipo === 'P' || tipo === 'PL' || tipo === 'R') saldo = credito - debito;
  return saldo;
}

async function balancete(userId, empresaId, ano, mes) {
  return balanceteCliente(userId, empresaId, ano, mes);
}

/** Visão humana — subcontas do cliente (PagSeguro, Restaurante, etc.) */
async function balanceteCliente(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);

  const r = await pool.query(
    `SELECT
       epc.codigo,
       epc.descricao,
       epc.tipo,
       epc.referencial_codigo,
       epc.origem,
       COALESCE(SUM(lp.debito), 0) AS debito,
       COALESCE(SUM(lp.credito), 0) AS credito
     FROM empresa_plano_conta epc
     LEFT JOIN lancamento_partida lp ON lp.conta_id = epc.id
     LEFT JOIN lancamento l ON l.id = lp.lancamento_id AND l.competencia = $2
     WHERE epc.empresa_id = $1 AND epc.analitica = true
     GROUP BY epc.id, epc.codigo, epc.descricao, epc.tipo, epc.referencial_codigo, epc.origem
     HAVING COALESCE(SUM(lp.debito), 0) > 0 OR COALESCE(SUM(lp.credito), 0) > 0
     ORDER BY epc.descricao`,
    [empresaId, comp]
  );

  return r.rows.map((row) => {
    const debito = Number(row.debito);
    const credito = Number(row.credito);
    const saldo = calcSaldo(row.tipo, debito, credito);
    return {
      conta: row.descricao,
      codigo: row.codigo,
      descricao: row.descricao,
      referencialCodigo: row.referencial_codigo,
      origem: row.origem,
      tipo: row.tipo,
      debito,
      credito,
      saldo,
    };
  });
}

/** Visão SPED — agrupado por referencial_codigo (pronto para ECD/I051) */
async function balanceteSped(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);

  const r = await pool.query(
    `SELECT
       epc.referencial_codigo,
       COALESCE(pcr.descricao, epc.referencial_codigo) AS descricao_sped,
       epc.tipo,
       COALESCE(SUM(lp.debito), 0) AS debito,
       COALESCE(SUM(lp.credito), 0) AS credito
     FROM empresa_plano_conta epc
     JOIN lancamento_partida lp ON lp.conta_id = epc.id
     JOIN lancamento l ON l.id = lp.lancamento_id AND l.competencia = $2
     LEFT JOIN plano_contas_referencial pcr ON pcr.codigo = epc.referencial_codigo
     WHERE epc.empresa_id = $1 AND epc.analitica = true AND epc.referencial_codigo IS NOT NULL
     GROUP BY epc.referencial_codigo, pcr.descricao, epc.tipo
     HAVING COALESCE(SUM(lp.debito), 0) > 0 OR COALESCE(SUM(lp.credito), 0) > 0
     ORDER BY epc.referencial_codigo`,
    [empresaId, comp]
  );

  return r.rows.map((row) => {
    const debito = Number(row.debito);
    const credito = Number(row.credito);
    const saldo = calcSaldo(row.tipo, debito, credito);
    return {
      conta: `${row.referencial_codigo} ${row.descricao_sped}`,
      codigo: row.referencial_codigo,
      descricao: row.descricao_sped,
      tipo: row.tipo,
      debito,
      credito,
      saldo,
    };
  });
}

/** Resumo de despesas em linguagem humana (WhatsApp / relatório cliente) */
async function resumoDespesasCliente(userId, empresaId, ano, mes) {
  const linhas = await balanceteCliente(userId, empresaId, ano, mes);
  return linhas
    .filter((l) => l.tipo === 'D' && l.saldo > 0)
    .map((l) => ({
      categoria: l.descricao,
      valor: l.saldo,
      referencialSped: l.referencialCodigo,
    }))
    .sort((a, b) => b.valor - a.valor);
}

async function razao(userId, empresaId, contaCodigo, { ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `
    SELECT l.data, l.historico, l.descricao_simples, l.documento, lp.debito, lp.credito, epc.codigo
    FROM lancamento_partida lp
    JOIN lancamento l ON l.id = lp.lancamento_id
    JOIN empresa_plano_conta epc ON epc.id = lp.conta_id
    WHERE l.empresa_id = $1 AND epc.codigo = $2`;
  const params = [empresaId, contaCodigo];
  if (ano && mes) {
    params.push(competenciaParam(ano, mes));
    sql += ` AND l.competencia = $${params.length}`;
  }
  sql += ' ORDER BY l.data, l.id';

  const r = await pool.query(sql, params);
  return r.rows.map((row) => ({
    data: row.data,
    historico: row.descricao_simples || row.historico,
    historicoTecnico: row.historico,
    documento: row.documento,
    debito: Number(row.debito),
    credito: Number(row.credito),
  }));
}

async function dre(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const linhas = await balanceteSped(userId, empresaId, ano, mes);

  const receitaBruta = linhas
    .filter((l) => l.tipo === 'R')
    .reduce((s, l) => s + Math.max(0, l.saldo), 0);
  const despesasRh = linhas
    .filter((l) => l.tipo === 'D' && l.codigo.startsWith('4.02.01'))
    .reduce((s, l) => s + Math.max(0, l.saldo), 0);
  const despesasAdmin = linhas
    .filter((l) => l.tipo === 'D' && l.codigo.startsWith('4.02.02'))
    .reduce((s, l) => s + Math.max(0, l.saldo), 0);
  const despesasFin = linhas
    .filter((l) => l.tipo === 'D' && l.codigo.startsWith('4.02.03.01'))
    .reduce((s, l) => s + Math.max(0, l.saldo), 0);
  const despesasTrib = linhas
    .filter((l) => l.tipo === 'D' && l.codigo.startsWith('4.02.03.02'))
    .reduce((s, l) => s + Math.max(0, l.saldo), 0);

  const despesasOp = despesasRh + despesasAdmin;
  const resultado = receitaBruta - despesasOp - despesasTrib - despesasFin;

  return [
    { linha: 'Receita bruta', valor: receitaBruta },
    { linha: '(-) Deduções', valor: 0 },
    { linha: 'Receita líquida', valor: receitaBruta, destaque: true },
    { linha: '(-) Despesas operacionais', valor: despesasOp },
    { linha: '(-) Despesas financeiras', valor: despesasFin },
    { linha: '(-) Despesas tributárias', valor: despesasTrib },
    { linha: 'Resultado do período', valor: resultado, destaque: true },
  ];
}

module.exports = {
  balancete,
  balanceteCliente,
  balanceteSped,
  resumoDespesasCliente,
  razao,
  dre,
};
