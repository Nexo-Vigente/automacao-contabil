/**
 * Migration 025: controle de obrigações entregues por empresa/competência.
 * Executar: node migrations/025_empresa_obrigacao_entrega.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_obrigacao_entrega (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  competencia CHAR(6) NOT NULL,
  tipo VARCHAR(30) NOT NULL,
  feito BOOLEAN NOT NULL DEFAULT false,
  feito_em TIMESTAMPTZ,
  protocolo TEXT,
  observacao TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(empresa_id, competencia, tipo)
);

CREATE INDEX IF NOT EXISTS idx_obrig_entrega_competencia
  ON empresa_obrigacao_entrega (competencia);

CREATE INDEX IF NOT EXISTS idx_obrig_entrega_empresa_comp
  ON empresa_obrigacao_entrega (empresa_id, competencia);
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 025: empresa_obrigacao_entrega OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
