/**
 * Totais contábeis para autopreenchimento DEFIS (DRE / lançamentos).
 */
const { pool } = require('../config/database');
const relatorioDominio = require('../modulos/contabilidade/relatorio-dominio.service');

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

async function contarLancamentosAno(empresaId, ano) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM lancamento
     WHERE empresa_id = $1 AND competencia >= $2 AND competencia <= $3`,
    [empresaId, `${ano}01`, `${ano}12`]
  );
  return Number(r.rows[0]?.n) || 0;
}

/** Soma movimento de contas de pró-labore no ano (slug ou referencial RH). */
async function somarProlaboreLancamentos(empresaId, ano) {
  const r = await pool.query(
    `SELECT COALESCE(SUM(lp.debito - lp.credito), 0)::numeric AS total
     FROM lancamento_partida lp
     JOIN lancamento l ON l.id = lp.lancamento_id AND l.empresa_id = $1
     JOIN empresa_plano_conta epc ON epc.id = lp.conta_id AND epc.empresa_id = $1
     WHERE l.competencia >= $2 AND l.competencia <= $3
       AND TRIM(epc.tipo) = 'D'
       AND (
         epc.slug = 'despesa:prolabore'
         OR epc.slug LIKE '%prolabore%'
         OR epc.codigo LIKE '4.02.01%'
         OR epc.codigo LIKE '4.02.02.01%'
       )`,
    [empresaId, `${ano}01`, `${ano}12`]
  );
  return round2(Math.max(0, Number(r.rows[0]?.total || 0)));
}

/**
 * Busca totais do ano na contabilidade (DRE hierárquica + pró-labore em lançamentos).
 */
async function agregarTotaisContabilidade(userId, empresaId, ano) {
  const anoStr = String(ano).slice(0, 4);
  const qtdLancamentos = await contarLancamentosAno(empresaId, anoStr);

  let dre = null;
  try {
    dre = await relatorioDominio.dreHierarquica(userId, empresaId, {
      ano: Number(anoStr),
      mes: 'todos',
    });
  } catch {
    dre = null;
  }

  const prolaboreLancamentos = await somarProlaboreLancamentos(empresaId, anoStr);
  const totaisDre = dre?.totais || {};
  const totalDespesasDre = round2(totaisDre.totalDespesas || 0);
  const receitaDre = round2(totaisDre.receitaBruta || 0);

  let fonte = 'sem_lancamentos';
  let totalDespesas = 0;

  if (totalDespesasDre > 0) {
    totalDespesas = totalDespesasDre;
    fonte = 'dre';
  } else if (prolaboreLancamentos > 0) {
    totalDespesas = prolaboreLancamentos;
    fonte = 'lancamentos_prolabore';
  }

  return {
    fonte,
    temLancamentos: qtdLancamentos > 0,
    qtdLancamentos,
    totalDespesas,
    prolaboreLancamentos,
    receitaDre,
    totaisDre,
    periodoLabel: dre?.periodo?.label || anoStr,
    dreDisponivel: !!dre && (dre.linhas || []).some((l) => l.tipo === 'conta'),
  };
}

module.exports = {
  agregarTotaisContabilidade,
  somarProlaboreLancamentos,
};
