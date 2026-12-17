/**
 * Consultor (IA) — tabelas no banco do escritório.
 * Portado do cerebro-contabil tenant-008–012 + referencia-002 (web cache).
 *
 * Executar: node scripts/aplicar-migration-consultor.js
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

const SQL = `
CREATE TABLE IF NOT EXISTS consultor_uso (
  id SERIAL PRIMARY KEY,
  mes CHAR(6) NOT NULL UNIQUE,
  mensagens INTEGER NOT NULL DEFAULT 0,
  tokens_in BIGINT NOT NULL DEFAULT 0,
  tokens_out BIGINT NOT NULL DEFAULT 0,
  buscas_web INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consultor_uso_modelo (
  id SERIAL PRIMARY KEY,
  mes CHAR(6) NOT NULL,
  modelo VARCHAR(80) NOT NULL,
  mensagens INTEGER NOT NULL DEFAULT 0,
  tokens_in BIGINT NOT NULL DEFAULT 0,
  tokens_out BIGINT NOT NULL DEFAULT 0,
  buscas_web INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (mes, modelo)
);

CREATE TABLE IF NOT EXISTS consultor_conversas (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  titulo TEXT NOT NULL DEFAULT 'Nova conversa',
  resumo_contexto TEXT,
  tokens_contexto INTEGER NOT NULL DEFAULT 0,
  resumos_contexto INTEGER NOT NULL DEFAULT 0,
  arquivada BOOLEAN NOT NULL DEFAULT FALSE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consultor_conversas_user
  ON consultor_conversas (user_id, atualizado_em DESC);

CREATE TABLE IF NOT EXISTS consultor_mensagens (
  id SERIAL PRIMARY KEY,
  conversa_id TEXT NOT NULL REFERENCES consultor_conversas(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  papel VARCHAR(16) NOT NULL CHECK (papel IN ('user', 'assistant')),
  conteudo TEXT,
  passos JSONB NOT NULL DEFAULT '[]'::jsonb,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consultor_mensagens_conversa
  ON consultor_mensagens (conversa_id, id);

CREATE TABLE IF NOT EXISTS consultor_documentos (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  conversa_id TEXT REFERENCES consultor_conversas(id) ON DELETE SET NULL,
  tipo VARCHAR(64) NOT NULL,
  titulo TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime VARCHAR(128) NOT NULL,
  tamanho_bytes INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consultor_documentos_user
  ON consultor_documentos (user_id, criado_em DESC);

CREATE INDEX IF NOT EXISTS idx_consultor_documentos_conversa
  ON consultor_documentos (conversa_id, criado_em DESC);

CREATE TABLE IF NOT EXISTS consultor_web_cache (
  id SERIAL PRIMARY KEY,
  termo TEXT NOT NULL,
  termo_norm TEXT NOT NULL,
  resultado TEXT,
  fonte VARCHAR(40) NOT NULL DEFAULT 'web_search',
  usos INTEGER NOT NULL DEFAULT 1,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consultor_web_cache_norm ON consultor_web_cache (termo_norm);
CREATE INDEX IF NOT EXISTS idx_consultor_web_cache_criado ON consultor_web_cache (criado_em DESC);
`;

async function up() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 054: tabelas consultor_* OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  up().catch((e) => {
    console.error('ERRO:', e.message);
    process.exit(1);
  });
}

module.exports = { up, SQL };
