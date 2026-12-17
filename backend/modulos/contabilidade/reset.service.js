/**
 * Limpa dados contábeis de uma empresa (para reteste do fluxo).
 * Opcionalmente reinicializa plano SPED (sintéticas + regras).
 */
const { pool } = require('../../config/database');
const { assertEmpresa } = require('./contabilidade.helpers');
const planoContasService = require('./plano-contas.service');

function resolverPeriodo({ escopo = 'todos', ano, mes } = {}) {
  if (!['mes', 'ano', 'todos'].includes(escopo)) throw new Error('Escopo de limpeza inválido.');
  if (escopo === 'todos') return { escopo, inicio: null, fim: null, compInicio: null, compFim: null };
  const anoN = Number(ano);
  const mesN = escopo === 'mes' ? Number(mes) : 1;
  if (!Number.isInteger(anoN) || anoN < 1990 || anoN > 2200) throw new Error('Ano inválido para limpeza.');
  if (!Number.isInteger(mesN) || mesN < 1 || mesN > 12) throw new Error('Mês inválido para limpeza.');
  const mesFim = escopo === 'mes' ? mesN : 12;
  const pad = (n) => String(n).padStart(2, '0');
  return {
    escopo,
    ano: anoN,
    mes: escopo === 'mes' ? mesN : null,
    inicio: `${anoN}-${pad(mesN)}-01`,
    fim: escopo === 'mes' ? `${anoN}-${pad(mesN)}-01` : `${anoN}-12-01`,
    compInicio: `${anoN}${pad(mesN)}`,
    compFim: `${anoN}${pad(mesFim)}`,
  };
}

async function limparPeriodo(client, empresaId, periodo) {
  const p = [empresaId, periodo.compInicio, periodo.compFim, periodo.inicio, periodo.fim];
  const pc = p.slice(0, 3);
  const pd = [empresaId, periodo.inicio, periodo.fim];
  const periodoSql = `empresa_id = $1 AND ano = LEFT($2, 4)::int AND mes BETWEEN RIGHT($2, 2)::int AND RIGHT($3, 2)::int`;
  const lancSql = `empresa_id = $1 AND competencia BETWEEN $2 AND $3`;
  const dataSql = `empresa_id = $1 AND data >= $2::date AND data < ($3::date + INTERVAL '1 month')`;
  const dataSqlCompleto = `empresa_id = $1 AND data >= $4::date AND data < ($5::date + INTERVAL '1 month')`;

  await client.query(`DELETE FROM contabil_fechamento_reabertura WHERE periodo_id IN (SELECT id FROM periodo_contabil WHERE ${periodoSql})`, pc);
  await client.query(`DELETE FROM contabil_fechamento_snapshot_saldo WHERE snapshot_id IN (SELECT id FROM contabil_fechamento_snapshot WHERE periodo_id IN (SELECT id FROM periodo_contabil WHERE ${periodoSql}))`, pc);
  await client.query(`DELETE FROM contabil_fechamento_snapshot WHERE periodo_id IN (SELECT id FROM periodo_contabil WHERE ${periodoSql})`, pc);
  await client.query(`DELETE FROM contabil_fechamento_check WHERE periodo_id IN (SELECT id FROM periodo_contabil WHERE ${periodoSql})`, pc);
  await client.query('DELETE FROM contabil_depreciacao WHERE empresa_id = $1 AND competencia BETWEEN $2 AND $3', pc);
  await client.query('DELETE FROM contabil_cmv_item WHERE execucao_id IN (SELECT id FROM contabil_cmv_execucao WHERE empresa_id = $1 AND competencia_inicio >= $2 AND competencia_fim <= $3)', pc);
  await client.query('DELETE FROM contabil_cmv_execucao WHERE empresa_id = $1 AND competencia_inicio >= $2 AND competencia_fim <= $3', pc);
  await client.query('DELETE FROM contabil_inventario_item WHERE inventario_id IN (SELECT id FROM contabil_inventario WHERE empresa_id = $1 AND competencia BETWEEN $2 AND $3)', pc);
  await client.query('DELETE FROM contabil_inventario WHERE empresa_id = $1 AND competencia BETWEEN $2 AND $3', pc);
  await client.query('DELETE FROM contabil_estoque_saldo WHERE empresa_id = $1 AND competencia BETWEEN $2 AND $3', pc);
  await client.query(`DELETE FROM contabil_estoque_movimento WHERE ${dataSql}`, pd);
  await client.query('DELETE FROM contabil_titulo_baixa WHERE (empresa_id = $1 AND data_baixa >= $4::date AND data_baixa < ($5::date + INTERVAL \'1 month\')) OR titulo_id IN (SELECT id FROM contabil_titulo WHERE empresa_id = $1 AND competencia BETWEEN $2 AND $3)', p);
  await client.query('DELETE FROM contabil_titulo WHERE empresa_id = $1 AND competencia BETWEEN $2 AND $3', pc);
  await client.query(`UPDATE extrato_movimento SET lancamento_id = NULL WHERE ${dataSqlCompleto} OR lancamento_id IN (SELECT id FROM lancamento WHERE ${lancSql})`, p);
  await client.query(`DELETE FROM contabil_evento WHERE lote_id IN (SELECT id FROM contabil_lote WHERE periodo_id IN (SELECT id FROM periodo_contabil WHERE ${periodoSql})) OR lancamento_id IN (SELECT id FROM lancamento WHERE ${lancSql})`, pc);
  await client.query(`DELETE FROM lancamento_partida WHERE lancamento_id IN (SELECT id FROM lancamento WHERE ${lancSql})`, pc);
  await client.query(`DELETE FROM lancamento WHERE ${lancSql}`, pc);
  await client.query(`DELETE FROM contabil_lote WHERE periodo_id IN (SELECT id FROM periodo_contabil WHERE ${periodoSql})`, pc);
  await client.query(`DELETE FROM extrato_movimento WHERE ${dataSql}`, pd);
  await client.query(`DELETE FROM periodo_contabil WHERE ${periodoSql}`, pc);
}

async function limparDadosContabeis(userId, empresaId, {
  escopo = 'todos', ano, mes, reinicializarPlano = false,
} = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const periodo = resolverPeriodo({ escopo, ano, mes });
  if (reinicializarPlano && escopo !== 'todos') {
    throw new Error('O plano SPED só pode ser reinicializado ao limpar todos os períodos.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (escopo !== 'todos') {
      await limparPeriodo(client, empresaId, periodo);
      await client.query('COMMIT');
      const rotulo = escopo === 'mes'
        ? `${String(periodo.mes).padStart(2, '0')}/${periodo.ano}`
        : String(periodo.ano);
      return { ok: true, escopo, ano: periodo.ano, mes: periodo.mes, mensagem: `Dados contábeis de ${rotulo} removidos.` };
    }
    await client.query(
      `UPDATE extrato_movimento SET lancamento_id = NULL
       WHERE empresa_id = $1`,
      [empresaId]
    );
    const tabelasNovas = [
      'contabil_fechamento_reabertura',
      'contabil_fechamento_snapshot_saldo',
      'contabil_fechamento_snapshot',
      'contabil_fechamento_check',
      'contabil_depreciacao',
      'contabil_bem',
      'contabil_cmv_item',
      'contabil_cmv_execucao',
      'contabil_inventario_item',
      'contabil_inventario',
      'contabil_estoque_saldo',
      'contabil_estoque_movimento',
      'contabil_produto_unidade_conversao',
      'contabil_produto',
      'contabil_titulo_baixa',
      'contabil_titulo',
      'contabil_saldo_abertura',
      'contabil_implantacao',
      'contabil_evento',
      'contabil_lote',
      'empresa_perfil_contabil',
    ];
    for (const tabela of tabelasNovas) {
      await client.query(`DELETE FROM ${tabela} WHERE empresa_id = $1`, [empresaId]);
    }
    await client.query('DELETE FROM lancamento_partida WHERE lancamento_id IN (SELECT id FROM lancamento WHERE empresa_id = $1)', [empresaId]);
    await client.query('DELETE FROM lancamento WHERE empresa_id = $1', [empresaId]);
    await client.query('DELETE FROM extrato_movimento WHERE empresa_id = $1', [empresaId]);
    await client.query('DELETE FROM periodo_contabil WHERE empresa_id = $1', [empresaId]);

    if (reinicializarPlano) {
      await client.query('DELETE FROM regra_classificacao_extrato WHERE empresa_id = $1', [empresaId]);
      await client.query('DELETE FROM empresa_plano_conta WHERE empresa_id = $1', [empresaId]);
      await client.query('UPDATE conta_bancaria SET conta_plano_id = NULL WHERE empresa_id = $1', [empresaId]);
    }

    await client.query('COMMIT');

    if (reinicializarPlano) {
      await planoContasService.inicializarPlanoEmpresa(empresaId);
    }

    return {
      ok: true,
      mensagem: reinicializarPlano
        ? 'Todos os dados contábeis foram removidos e o plano SPED foi reinicializado. Contas bancárias mantidas.'
        : 'Todos os dados contábeis de todos os períodos foram removidos. Plano de contas e contas bancárias mantidos.',
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  resolverPeriodo,
  limparPeriodo,
  limparDadosContabeis,
};
