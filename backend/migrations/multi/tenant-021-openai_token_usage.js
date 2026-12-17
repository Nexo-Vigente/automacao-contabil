/**
 * Uso de tokens OpenAI: ledger + totais agregados no usuário.
 * Executar: node migrations/021_openai_token_usage.js
 */
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || (console.error('Preencha DB_NAME em backend/.env'), process.exit(1)),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

async function up() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS openai_usage_events (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        model VARCHAR(96) NOT NULL,
        source VARCHAR(64) NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER,
        cost_usd NUMERIC(18, 10) NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_openai_usage_user_created
        ON openai_usage_events (user_id, created_at DESC);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_openai_usage_user_model
        ON openai_usage_events (user_id, model);
    `);

    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS openai_spend_usd_lifetime NUMERIC(18, 10) NOT NULL DEFAULT 0;
    `);
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS openai_input_tokens_lifetime BIGINT NOT NULL DEFAULT 0;
    `);
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS openai_output_tokens_lifetime BIGINT NOT NULL DEFAULT 0;
    `);

    console.log('Migration 021: openai_usage_events + colunas users OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => {
  console.error(e);
  process.exit(1);
});
