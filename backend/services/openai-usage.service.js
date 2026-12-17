/**
 * Registro de uso OpenAI (estimativa de custo alinhada à tabela de preços do projeto)
 * e totais por usuário. Reconciliável com a fatura da API via tokens * tarifa.
 */

const { pool } = require('../config/database');
const { estimateCostUsd } = require('../config/openai-leis-assistente-models');

const SOURCE_LEIS_ASSISTENTE = 'leis_assistente_chat';
const SOURCE_LEIS_ASK = 'leis_assistente_ask';
const SOURCE_LEIS_ESTUDO_AGENT = 'leis_estudo_agent';

/**
 * @param {object} params
 * @param {number} [params.userId] - se omitido, não grava
 * @param {string} params.model
 * @param {string} params.source
 * @param {object} [params.usage] - prompt_tokens, completion_tokens, total_tokens
 * @returns {Promise<{ costUsd: number, recorded: boolean }>}
 */
async function recordOpenAIUsage({ userId, model, source, usage }) {
  if (!userId) {
    return { costUsd: estimateCostUsd(model, usage), recorded: false };
  }

  const costUsd = estimateCostUsd(model, usage);
  const pt = Math.max(0, parseInt(usage?.prompt_tokens, 10) || 0);
  const ct = Math.max(0, parseInt(usage?.completion_tokens, 10) || 0);
  const tt =
    usage?.total_tokens != null
      ? parseInt(usage.total_tokens, 10) || null
      : pt + ct > 0
        ? pt + ct
        : null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `
      INSERT INTO openai_usage_events
        (user_id, model, source, prompt_tokens, completion_tokens, total_tokens, cost_usd)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [userId, String(model), String(source), pt, ct, tt, costUsd]
    );
    await client.query(
      `
      UPDATE users SET
        openai_spend_usd_lifetime = COALESCE(openai_spend_usd_lifetime, 0) + $2::numeric,
        openai_input_tokens_lifetime = COALESCE(openai_input_tokens_lifetime, 0) + $3,
        openai_output_tokens_lifetime = COALESCE(openai_output_tokens_lifetime, 0) + $4
      WHERE id = $1
      `,
      [userId, costUsd, pt, ct]
    );
    await client.query('COMMIT');
    return { costUsd, recorded: true };
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Totais do usuário + opcionalmente quebra por modelo.
 */
async function getUserOpenaiSummary(userId, { byModel = false } = {}) {
  const u = await pool.query(
    `
    SELECT
      id,
      openai_spend_usd_lifetime,
      openai_input_tokens_lifetime,
      openai_output_tokens_lifetime
    FROM users WHERE id = $1
    `,
    [userId]
  );
  if (u.rows.length === 0) return null;
  const row = u.rows[0];
  const out = {
    spendUsdLifetime: parseFloat(row.openai_spend_usd_lifetime) || 0,
    inputTokensLifetime: parseInt(row.openai_input_tokens_lifetime, 10) || 0,
    outputTokensLifetime: parseInt(row.openai_output_tokens_lifetime, 10) || 0,
  };
  if (byModel) {
    const m = await pool.query(
      `
      SELECT
        model,
        COUNT(*)::int AS calls,
        COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
        COALESCE(SUM(cost_usd), 0)::numeric AS spend_usd
      FROM openai_usage_events
      WHERE user_id = $1
      GROUP BY model
      ORDER BY SUM(cost_usd) DESC, model ASC
      `,
      [userId]
    );
    out.byModel = m.rows.map((r) => ({
      model: r.model,
      calls: r.calls,
      prompt_tokens: String(r.prompt_tokens),
      completion_tokens: String(r.completion_tokens),
      spend_usd: parseFloat(r.spend_usd) || 0,
    }));
  }
  return out;
}

module.exports = {
  recordOpenAIUsage,
  getUserOpenaiSummary,
  SOURCE_LEIS_ASSISTENTE,
  SOURCE_LEIS_ASK,
  SOURCE_LEIS_ESTUDO_AGENT,
};
