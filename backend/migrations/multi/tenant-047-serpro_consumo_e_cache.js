/**
 * Consumo Serpro (Integra Contador): ledger de chamadas + cache de respostas.
 * Espelha o padrão de openai_usage_events (migration 021).
 * Executar: node migrations/047_serpro_consumo_e_cache.js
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
    // Ledger: 1 linha por chamada feita ao Serpro (visibilidade de consumo)
    await client.query(`
      CREATE TABLE IF NOT EXISTS serpro_consumo_events (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        cnpj VARCHAR(14),
        metodo VARCHAR(16) NOT NULL,            -- Consultar | Emitir | Declarar | Apoiar | Monitorar
        servico VARCHAR(96),                    -- idServico (ex.: PGDASD-CONSEXTRATO16)
        custo_estimado NUMERIC(10,4) NOT NULL DEFAULT 0,  -- estimativa (Faixa 1); real vem da fatura
        sincronizacao BOOLEAN NOT NULL DEFAULT FALSE,     -- veio de "Sincronizar" explícito?
        http_status INTEGER,
        criado_em TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_serpro_consumo_user_data
        ON serpro_consumo_events (user_id, criado_em DESC);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_serpro_consumo_servico
        ON serpro_consumo_events (servico, criado_em DESC);
    `);

    // Cache: resposta do Serpro guardada para servir sem nova chamada (Fase 2)
    await client.query(`
      CREATE TABLE IF NOT EXISTS serpro_cache (
        id BIGSERIAL PRIMARY KEY,
        cnpj VARCHAR(14) NOT NULL,
        metodo VARCHAR(96) NOT NULL,            -- ex.: 'das-painel'
        chave VARCHAR(96) NOT NULL DEFAULT '',  -- ex.: ano-calendário
        payload JSONB NOT NULL,
        sincronizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (cnpj, metodo, chave)
      );
    `);

    console.log('Migration 047: serpro_consumo_events + serpro_cache OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => {
  console.error(e);
  process.exit(1);
});
