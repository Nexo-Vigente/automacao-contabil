/**
 * Conciliação bancária — fase 1: auto-conciliar movimentos já lançados.
 */
const { pool } = require('../../config/database');
const { assertEmpresa, competenciaParam, round2 } = require('./contabilidade.helpers');
const { emSimulacao } = require('../../nucleo/ambiente/simulacao');

async function conciliarAutomatico(userId, empresaId, { ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `UPDATE extrato_movimento
             SET status = 'conciliado'
             WHERE empresa_id = $1 AND status = 'lancado' AND lancamento_id IS NOT NULL`;
  const params = [empresaId];

  if (ano && mes) {
    const comp = competenciaParam(ano, mes);
    const ini = `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`;
    const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
    params.push(ini, fim);
    sql += ` AND data >= $2::date AND data <= $3::date`;
  }
  sql += ' RETURNING id';

  const r = await pool.query(sql, params);

  const pgdasMatch = await conciliarPagamentosFiscais(empresaId, ano, mes);

  return {
    conciliados: r.rowCount,
    pagamentosFiscaisVinculados: pgdasMatch,
  };
}

/** Marca como conciliado extrato que bate com valor do DAS/MIT (tolerância R$ 0,05). */
async function conciliarPagamentosFiscais(empresaId, ano, mes) {
  if (!ano || !mes) return 0;
  const comp = competenciaParam(ano, mes);
  let totalDevido = 0;

  // Ambiente Simulado: DAS/MIT simulados não conciliam com o extrato real.
  if (emSimulacao()) return 0;
  const pgdas = await pool.query(
    `SELECT total_devido FROM empresa_pgdas_transmissao
     WHERE empresa_id = $1 AND competencia = $2 AND NOT sem_movimento
     ORDER BY transmitido_em DESC LIMIT 1`,
    [empresaId, comp]
  );
  if (pgdas.rows[0]?.total_devido) {
    totalDevido = round2(pgdas.rows[0].total_devido);
  } else {
    const lp = await pool.query(
      `SELECT resultado FROM empresa_apuracao_lp WHERE empresa_id = $1 AND competencia = $2`,
      [empresaId, comp]
    );
    const res = lp.rows[0]?.resultado;
    if (res?.totalDevidoMes) totalDevido = round2(res.totalDevidoMes);
  }
  if (totalDevido <= 0) return 0;

  const ini = `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`;
  const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
  const movs = await pool.query(
    `SELECT id, valor, descricao FROM extrato_movimento
     WHERE empresa_id = $1 AND tipo = 'D'
       AND data >= $2::date AND data <= $3::date
       AND status IN ('lancado', 'classificado')
       AND (descricao ILIKE '%receita federal%' OR descricao ILIKE '%dar%' OR descricao ILIKE '%das%')`,
    [empresaId, ini, fim]
  );

  let vinculados = 0;
  for (const m of movs.rows) {
    if (Math.abs(round2(m.valor) - totalDevido) <= 0.05) {
      await pool.query(
        `UPDATE extrato_movimento SET status = 'conciliado' WHERE id = $1`,
        [m.id]
      );
      vinculados += 1;
    }
  }
  return vinculados;
}

async function listarPendentes(userId, empresaId, { ano, mes } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  let sql = `SELECT em.*, l.historico AS lanc_historico
             FROM extrato_movimento em
             LEFT JOIN lancamento l ON l.id = em.lancamento_id
             WHERE em.empresa_id = $1 AND em.status IN ('pendente', 'classificado', 'lancado')`;
  const params = [empresaId];
  if (ano && mes) {
    const comp = competenciaParam(ano, mes);
    const ini = `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`;
    const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
    params.push(ini, fim);
    sql += ` AND em.data >= $2::date AND em.data <= $3::date`;
  }
  sql += ' ORDER BY em.data DESC';
  const r = await pool.query(sql, params);
  return r.rows;
}

module.exports = {
  conciliarAutomatico,
  listarPendentes,
};
