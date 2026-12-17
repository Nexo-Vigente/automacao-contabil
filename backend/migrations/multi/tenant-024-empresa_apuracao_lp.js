/**
 * Migration 024: apuração LP por empresa/competência.
 * Executar: node migrations/024_empresa_apuracao_lp.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_apuracao_lp (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  competencia CHAR(6) NOT NULL,
  receita_mes NUMERIC(15,2) NOT NULL DEFAULT 0,
  receita_trimestre NUMERIC(15,2) NOT NULL DEFAULT 0,
  resultado JSONB NOT NULL DEFAULT '{}'::jsonb,
  mit_json JSONB,
  transmitido_em TIMESTAMPTZ,
  protocolo_mit TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_apuracao_lp_empresa_comp
  ON empresa_apuracao_lp (empresa_id, competencia);

CREATE INDEX IF NOT EXISTS idx_apuracao_lp_empresa_criado
  ON empresa_apuracao_lp (empresa_id, criado_em DESC);
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 024: empresa_apuracao_lp OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
