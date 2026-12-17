/**
 * Períodos contábeis e pipeline mensal.
 */
const { pool } = require('../../config/database');
const { assertEmpresa, competenciaParam } = require('./contabilidade.helpers');
const { dataIso } = require('./data-contabil');
const crypto = require('crypto');
const diagnosticoMensal = require('./ciclos/diagnostico-mensal.service');

const ETAPAS = ['extrato', 'classificar', 'lancar', 'conciliar', 'fechar'];

async function contagemExtrato(empresaId, ano, mes) {
  const comp = competenciaParam(ano, mes);
  const ini = `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`;
  const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
  const r = await pool.query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
       COUNT(*) FILTER (WHERE status = 'sugerido')::int AS sugeridos,
       COUNT(*) FILTER (WHERE status IN ('classificado', 'lancado', 'conciliado'))::int AS classificados,
       COUNT(*) FILTER (WHERE status IN ('lancado', 'conciliado'))::int AS lancados,
       COUNT(*) FILTER (WHERE status = 'conciliado')::int AS conciliados
     FROM extrato_movimento
     WHERE empresa_id = $1 AND data >= $2::date AND data <= $3::date`,
    [empresaId, ini, fim]
  );
  return r.rows[0];
}

async function contagemLancamentos(empresaId, ano, mes) {
  const comp = competenciaParam(ano, mes);
  const r = await pool.query(
    `SELECT COUNT(*)::int AS total FROM lancamento
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, comp]
  );
  return Number(r.rows[0]?.total || 0);
}

async function statusPeriodo(empresaId, ano, mes) {
  const comp = competenciaParam(ano, mes);
  const r = await pool.query(
    `SELECT * FROM periodo_contabil WHERE empresa_id = $1 AND ano = $2 AND mes = $3`,
    [empresaId, ano, mes]
  );
  const ext = await contagemExtrato(empresaId, ano, mes);
  const lancManual = await contagemLancamentos(empresaId, ano, mes);

  const etapas = [];
  if (ext.total > 0 || lancManual > 0) etapas.push('extrato');
  if (ext.total > 0 && ext.pendentes === 0 && ext.sugeridos === 0) etapas.push('classificar');
  if (ext.lancados > 0 || lancManual > 0) etapas.push('lancar');
  if (
    (ext.total > 0 && ext.conciliados === ext.total)
    || (ext.total > 0 && ext.lancados === ext.total)
    || (ext.total === 0 && lancManual > 0)
  ) {
    etapas.push('conciliar');
  }
  if (r.rows[0]?.status === 'fechado') etapas.push('fechar');

  return {
    ano,
    mes,
    etapas,
    fechadoEm: dataIso(r.rows[0]?.fechado_em),
    status: r.rows[0]?.status || 'aberto',
    contadores: {
      extratoTotal: ext.total,
      extratoPendentes: ext.pendentes,
      extratoSugeridos: ext.sugeridos,
      extratoLancados: ext.lancados,
      lancamentos: lancManual,
    },
  };
}

async function pipelineAno(userId, empresaId, ano, refMes = 12) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const meses = [];
  const limite = Math.min(12, Number(refMes) || 12);
  for (let m = 1; m <= limite; m += 1) {
    meses.push(await statusPeriodo(empresaId, Number(ano), m));
  }
  return { ano: Number(ano), meses, etapasDef: ETAPAS };
}

async function fecharPeriodo(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const st = await statusPeriodo(empresaId, ano, mes);
  const pendentes = Number(st.contadores.extratoPendentes || 0);
  const sugeridos = Number(st.contadores.extratoSugeridos || 0);
  if (pendentes > 0 || sugeridos > 0) {
    throw new Error(`Período com OFX incompleto: ${pendentes} pendente(s) e ${sugeridos} sugestão(ões) aguardando revisão.`);
  }
  if (st.contadores.extratoTotal > 0 && st.contadores.extratoLancados !== st.contadores.extratoTotal) {
    throw new Error('Período com movimentos OFX ainda não lançados/conciliados.');
  }
  if (!st.etapas.includes('lancar')) {
    throw new Error('Período sem lançamentos — não é possível fechar.');
  }
  const perfil = await pool.query(
    'SELECT 1 FROM empresa_perfil_contabil WHERE empresa_id = $1',
    [empresaId]
  );
  if (!perfil.rowCount) throw new Error('Configure o perfil contábil da empresa antes do fechamento.');
  const abertura = await pool.query(
    `SELECT 1 FROM contabil_implantacao
     WHERE empresa_id = $1 AND status = 'implantada' LIMIT 1`,
    [empresaId]
  );
  if (!abertura.rowCount) {
    throw new Error('Saldos de abertura ausentes: relatórios ainda são apenas movimento do período.');
  }
  const competencia = competenciaParam(ano, mes);
  const diagnostico = await diagnosticoMensal.diagnosticarEPersistir(empresaId, competencia);
  if (!diagnostico.podeFechar) {
    const detalhes = diagnostico.bloqueios.map((item) => item.detalhe).join(' ');
    throw new Error(`Fechamento bloqueado por ${diagnostico.quantidadeBloqueios} gate(s): ${detalhes}`);
  }
  const client = await pool.connect();
  let r;
  try {
    await client.query('BEGIN');
    r = await client.query(
      `INSERT INTO periodo_contabil
        (empresa_id, ano, mes, status, fechado_em, fechado_por, fechamento_versao)
       VALUES ($1, $2, $3, 'fechado', NOW(), $4, 1)
       ON CONFLICT (empresa_id, ano, mes)
       DO UPDATE SET status = 'fechado', fechado_em = NOW(), fechado_por = $4,
         fechamento_versao = periodo_contabil.fechamento_versao + 1
       RETURNING *`,
      [empresaId, ano, mes, userId]
    );
    const saldos = await client.query(
      `SELECT c.id AS conta_id, c.codigo, c.descricao, TRIM(c.tipo) AS tipo,
        COALESCE(SUM(lp.debito), 0) AS total_debitos,
        COALESCE(SUM(lp.credito), 0) AS total_creditos,
        COALESCE(SUM(lp.debito - lp.credito), 0) AS saldo
       FROM empresa_plano_conta c
       LEFT JOIN lancamento_partida lp ON lp.conta_id = c.id
         AND EXISTS (
           SELECT 1 FROM lancamento l
           WHERE l.id = lp.lancamento_id
             AND l.empresa_id = c.empresa_id AND l.competencia <= $2
         )
       WHERE c.empresa_id = $1
       GROUP BY c.id, c.codigo, c.descricao, c.tipo ORDER BY c.codigo`,
      [empresaId, competencia]
    );
    const totais = await client.query(
      `SELECT COALESCE(SUM(lp.debito), 0) AS debitos,
        COALESCE(SUM(lp.credito), 0) AS creditos,
        COUNT(DISTINCT l.id)::int AS quantidade
       FROM lancamento l JOIN lancamento_partida lp ON lp.lancamento_id = l.id
       WHERE l.empresa_id = $1 AND l.competencia = $2`,
      [empresaId, competencia]
    );
    const lancamentosSnapshot = await client.query(
      `SELECT l.id, l.lote_id, l.versao, l.status
       FROM lancamento l
       WHERE l.empresa_id = $1 AND l.competencia = $2
       ORDER BY l.data, l.id`,
      [empresaId, competencia]
    );
    const dados = {
      competencia,
      diagnostico,
      saldos: saldos.rows,
      totais: totais.rows[0],
      lancamentos: lancamentosSnapshot.rows,
    };
    const hash = crypto.createHash('sha256').update(JSON.stringify(dados)).digest('hex');
    const snapshot = await client.query(
      `INSERT INTO contabil_fechamento_snapshot
        (empresa_id, periodo_id, versao, hash_conteudo, total_debitos,
         total_creditos, quantidade_lancamentos, dados, fechado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
       RETURNING id`,
      [
        empresaId,
        r.rows[0].id,
        r.rows[0].fechamento_versao,
        hash,
        totais.rows[0].debitos,
        totais.rows[0].creditos,
        totais.rows[0].quantidade,
        JSON.stringify(dados),
        userId,
      ]
    );
    for (const saldo of saldos.rows) {
      const valor = Number(saldo.saldo);
      await client.query(
        `INSERT INTO contabil_fechamento_snapshot_saldo
          (snapshot_id, empresa_id, conta_id, total_debitos, total_creditos, saldo, natureza)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          snapshot.rows[0].id,
          empresaId,
          saldo.conta_id,
          saldo.total_debitos,
          saldo.total_creditos,
          Math.abs(valor),
          valor >= 0 ? 'D' : 'C',
        ]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return {
    ano,
    mes,
    fechadoEm: dataIso(r.rows[0].fechado_em),
    status: 'fechado',
  };
}

async function reabrirPeriodo(userId, empresaId, ano, mes, motivo) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const justificativa = String(motivo || '').trim();
  if (justificativa.length < 10) throw new Error('Informe uma justificativa de reabertura com ao menos 10 caracteres.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const periodo = await client.query(
      `SELECT * FROM periodo_contabil
       WHERE empresa_id = $1 AND ano = $2 AND mes = $3 FOR UPDATE`,
      [empresaId, ano, mes]
    );
    if (!periodo.rowCount || periodo.rows[0].status !== 'fechado') {
      throw new Error('Período fechado não encontrado.');
    }
    const snapshot = await client.query(
      `SELECT * FROM contabil_fechamento_snapshot
       WHERE empresa_id = $1 AND periodo_id = $2
       ORDER BY versao DESC LIMIT 1`,
      [empresaId, periodo.rows[0].id]
    );
    if (!snapshot.rowCount) throw new Error('Snapshot do fechamento não encontrado.');
    const reabertura = await client.query(
      `INSERT INTO contabil_fechamento_reabertura
        (empresa_id, periodo_id, snapshot_id, motivo, solicitado_por,
         autorizado_por, status, autorizado_em, executado_em)
       VALUES ($1, $2, $3, $4, $5, $5, 'executada', NOW(), NOW())
       RETURNING *`,
      [empresaId, periodo.rows[0].id, snapshot.rows[0].id, justificativa, userId]
    );
    await client.query(
      `UPDATE periodo_contabil
       SET status = 'aberto', reaberto_em = NOW(), reaberto_por = $2,
           motivo_reabertura = $3
       WHERE id = $1`,
      [periodo.rows[0].id, userId, justificativa]
    );
    await client.query('COMMIT');
    return { ...reabertura.rows[0], statusPeriodo: 'aberto' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function mesesStatusAno(mesesPipeline, ano, refMes) {
  const hoje = new Date();
  const anoAtual = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;
  return Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1;
    const st = mesesPipeline.find((m) => m.mes === mes) || { etapas: [] };
    const fechado = st.etapas.includes('fechar');
    if (ano < anoAtual || (ano === anoAtual && mes < mesAtual - 1)) {
      if (!fechado && st.etapas.length === 0) return 'atraso';
      if (!fechado) return 'atraso';
      return 'ok';
    }
    if (ano === anoAtual && mes === refMes) return fechado ? 'ok' : 'atual';
    if (fechado) return 'ok';
    if (st.etapas.length > 0) return 'atual';
    return 'futuro';
  });
}

function contarPendencias(mesesPipeline, refMes) {
  let n = 0;
  for (let m = 1; m <= refMes; m += 1) {
    const st = mesesPipeline.find((x) => x.mes === m) || { etapas: [] };
    if (!st.etapas.includes('fechar')) n += 1;
  }
  return n;
}

async function carteiraAno(userId, empresaIds, ano, refMes) {
  const out = {};
  for (const id of empresaIds) {
    const empresa = await assertEmpresa(userId, id);
    if (!empresa) continue;
    const pipe = await pipelineAno(userId, id, ano, refMes);
    out[id] = {
      mesesStatus: mesesStatusAno(pipe.meses, Number(ano), refMes),
      pendencias: contarPendencias(pipe.meses, refMes),
    };
  }
  return out;
}

module.exports = {
  ETAPAS,
  pipelineAno,
  statusPeriodo,
  fecharPeriodo,
  reabrirPeriodo,
  mesesStatusAno,
  contarPendencias,
  carteiraAno,
};
