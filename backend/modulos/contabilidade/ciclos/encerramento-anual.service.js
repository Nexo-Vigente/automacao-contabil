const {
  prepararEncerramentoAnual,
  prepararReversaoEncerramento,
} = require('./encerramento-anual');
const crypto = require('crypto');

function criarEncerramentoAnualService({ db, lancamentos } = {}) {
  const banco = db || require('../../../config/database').pool;
  const lancamentoService = lancamentos || require('../lancamento.service');

  async function saldosResultado(empresaId, ano) {
    const resultado = await banco.query(
      `SELECT c.id, c.codigo, c.descricao,
              COALESCE(SUM(lp.debito), 0) AS debito,
              COALESCE(SUM(lp.credito), 0) AS credito
       FROM empresa_plano_conta c
       LEFT JOIN lancamento_partida lp ON lp.conta_id = c.id
       LEFT JOIN lancamento l ON l.id = lp.lancamento_id
         AND l.empresa_id = c.empresa_id
         AND l.competencia BETWEEN $2 AND $3
         AND l.origem NOT IN ('encerramento_anual', 'reversao_encerramento_anual')
         AND l.status <> 'rascunho'
       WHERE c.empresa_id = $1 AND c.analitica = true
         AND (c.codigo LIKE '3.%' OR c.codigo LIKE '4.%')
       GROUP BY c.id, c.codigo, c.descricao
       HAVING ABS(COALESCE(SUM(lp.debito), 0) - COALESCE(SUM(lp.credito), 0)) > 0.004
       ORDER BY c.codigo`,
      [empresaId, `${ano}01`, `${ano}12`],
    );
    return resultado.rows;
  }

  async function encerrar({
    empresaId,
    userId,
    ano,
    contaResultadoId,
    contaPatrimonioLiquidoId,
  } = {}) {
    const id = Number(empresaId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Empresa inválida.');
    const exercicio = Number(ano);
    const existente = await banco.query(
      `SELECT id FROM lancamento
       WHERE empresa_id = $1 AND origem = 'encerramento_anual'
         AND competencia = $2 AND status <> 'estornado'
       LIMIT 1`,
      [id, `${exercicio}12`],
    );
    if (existente.rowCount) {
      return { idempotente: true, snapshot: existente.rows[0] };
    }

    const contas = await saldosResultado(id, exercicio);
    const preparado = prepararEncerramentoAnual({
      empresaId: id,
      ano: exercicio,
      contas,
      contaResultadoId,
      contaPatrimonioLiquidoId,
    });
    const client = await banco.connect();
    try {
      await client.query('BEGIN');
      const ids = [];
      for (const lancamento of preparado.lancamentos) {
        const salvo = await lancamentoService.criarIntegracao(client, {
          ...lancamento,
          empresaId: id,
          userId,
          tipoLote: 'fechamento',
        });
        ids.push(salvo.id);
      }
      const dados = { ...preparado, lancamentoIds: ids };
      const periodo = await client.query(
        `INSERT INTO periodo_contabil (empresa_id, ano, mes, status)
         VALUES ($1, $2, 12, 'aberto')
         ON CONFLICT (empresa_id, ano, mes) DO UPDATE SET ano = EXCLUDED.ano
         RETURNING id`,
        [id, exercicio],
      );
      const hash = crypto.createHash('sha256').update(JSON.stringify(dados)).digest('hex');
      const versao = await client.query(
        `SELECT COALESCE(MAX(versao), 0)::int + 1 AS proxima
         FROM contabil_fechamento_snapshot WHERE periodo_id = $1`,
        [periodo.rows[0].id],
      );
      const snapshot = await client.query(
        `INSERT INTO contabil_fechamento_snapshot
          (empresa_id, periodo_id, versao, hash_conteudo, resultado_periodo,
           quantidade_lancamentos, dados, fechado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         RETURNING *`,
        [
          id,
          periodo.rows[0].id,
          versao.rows[0].proxima,
          hash,
          preparado.resultado,
          ids.length,
          JSON.stringify({ tipo: 'encerramento_anual', ano: exercicio, ...dados }),
          userId || null,
        ],
      );
      await client.query('COMMIT');
      return { idempotente: false, encerramento: dados, snapshot: snapshot.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function reverter({ empresaId, userId, ano, motivo, data } = {}) {
    const id = Number(empresaId);
    const exercicio = Number(ano);
    const client = await banco.connect();
    try {
      await client.query('BEGIN');
      const atual = await client.query(
        `SELECT s.* FROM contabil_fechamento_snapshot s
         JOIN periodo_contabil p ON p.id = s.periodo_id
         WHERE s.empresa_id = $1 AND p.ano = $2 AND p.mes = 12
           AND s.dados->>'tipo' = 'encerramento_anual'
         ORDER BY s.versao DESC LIMIT 1 FOR UPDATE`,
        [id, exercicio],
      );
      if (!atual.rowCount) throw new Error('Encerramento anual ativo não encontrado.');
      const encerramento = typeof atual.rows[0].dados === 'string'
        ? JSON.parse(atual.rows[0].dados)
        : atual.rows[0].dados;
      const reversao = prepararReversaoEncerramento(encerramento, { motivo, data });
      const ids = [];
      for (const lancamento of encerramento.lancamentos) {
        await lancamentoService.removerIntegracao(
          client,
          id,
          lancamento.origem,
          lancamento.origemId,
          userId,
        );
      }
      const estornos = await client.query(
        `SELECT id FROM lancamento
         WHERE empresa_id = $1 AND origem = 'estorno'
           AND competencia = $2 ORDER BY id DESC LIMIT $3`,
        [id, `${exercicio}12`, encerramento.lancamentos.length],
      );
      ids.push(...estornos.rows.map((row) => row.id));
      await client.query('COMMIT');
      return { ...reversao, lancamentoIds: ids };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return { saldosResultado, encerrar, reverter };
}

const service = criarEncerramentoAnualService();

module.exports = {
  ...service,
  criarEncerramentoAnualService,
};
