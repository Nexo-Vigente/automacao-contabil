/**
 * Rascunho de treinamento (checkpoint) para retomar lotes após queda/rede.
 * Executar: node migrations/019_leis_imobiliarias_treinamento_rascunhos.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS leis_imobiliarias_treinamento_rascunhos (
  id SERIAL PRIMARY KEY,
  lei_id INTEGER NOT NULL REFERENCES leis_imobiliarias(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  partes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  lotes_total INTEGER NOT NULL,
  blocos_total INTEGER NOT NULL,
  modelo_mapa TEXT,
  conteudo_fingerprint TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(lei_id, nome)
);

CREATE INDEX IF NOT EXISTS idx_treino_rascunho_lei
  ON leis_imobiliarias_treinamento_rascunhos(lei_id, updated_at DESC);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela leis_imobiliarias_treinamento_rascunhos OK.');
  } catch (err) {
    console.error('Erro migration 019:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
