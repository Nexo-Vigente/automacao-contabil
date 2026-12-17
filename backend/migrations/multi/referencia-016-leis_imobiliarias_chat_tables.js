/**
 * Migration 016: conversas e mensagens do chat de leis imobiliarias.
 *
 * Executar: node migrations/016_leis_imobiliarias_chat_tables.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS leis_imobiliarias_conversations (
  id SERIAL PRIMARY KEY,
  lei_id INTEGER NOT NULL REFERENCES leis_imobiliarias(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL DEFAULT 'Nova conversa',
  contextos JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leis_imobiliarias_messages (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES leis_imobiliarias_conversations(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leis_imob_conv_lei ON leis_imobiliarias_conversations(lei_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_leis_imob_msg_conv ON leis_imobiliarias_messages(conversation_id, id);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabelas de chat de leis imobiliarias criadas/verificadas.');
  } catch (err) {
    console.error('Erro na migration 016:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
