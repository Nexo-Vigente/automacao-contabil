/**
 * Migration 045: DCTFWeb da folha (previdenciária) — recibo/guia pós S-1299.
 * Uso: node migrations/045_esocial_dctfweb_folha.js
 */
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS esocial_dctfweb_folha (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  competencia CHAR(6) NOT NULL,
  numero_recibo TEXT,
  transmitido_em TIMESTAMPTZ,
  recibo_path TEXT,
  guia_path TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, competencia)
);

COMMENT ON TABLE esocial_dctfweb_folha IS 'DCTFWeb previdenciária (folha/pró-labore) por competência: recibo + guia DARF, separada da fiscal';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela esocial_dctfweb_folha criada/ok.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
