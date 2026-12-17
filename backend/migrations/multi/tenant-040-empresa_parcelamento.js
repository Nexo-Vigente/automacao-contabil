/**
 * Migration 040: parcelamentos tributários ativos por empresa (auditoria).
 * Executar: node migrations/040_empresa_parcelamento.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_parcelamento (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL DEFAULT 0,
  tipo VARCHAR(32) NOT NULL DEFAULT 'das_sn',
  descricao VARCHAR(255),
  valor_parcela NUMERIC(12,2),
  data_inicio DATE NOT NULL,
  data_fim DATE,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_empresa_parcelamento_empresa
  ON empresa_parcelamento (empresa_id, ativo);

COMMENT ON TABLE empresa_parcelamento IS 'Parcelamentos tributários ativos (DAS, REFIS, PERT…) — exige guia na auditoria quando vigente no mês';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 040: empresa_parcelamento OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
