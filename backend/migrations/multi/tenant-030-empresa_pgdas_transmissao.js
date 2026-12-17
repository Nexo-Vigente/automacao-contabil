/**
 * Migration 030: auditoria PGDAS-D transmitido (payload + paths dos PDFs).
 * Executar: node migrations/030_empresa_pgdas_transmissao.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_pgdas_transmissao (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  competencia CHAR(6) NOT NULL,
  numero_declaracao VARCHAR(20),
  tipo_declaracao SMALLINT NOT NULL DEFAULT 1,
  sem_movimento BOOLEAN NOT NULL DEFAULT false,
  receita_pa NUMERIC(15, 2),
  total_devido NUMERIC(15, 2),
  numero_das VARCHAR(24),
  payload_enviado JSONB,
  resposta_serpro JSONB,
  memoria_calculo JSONB,
  valores_devidos JSONB,
  arquivos JSONB,
  das_erro TEXT,
  transmitido_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pgdas_tx_empresa_comp
  ON empresa_pgdas_transmissao (empresa_id, competencia);

CREATE INDEX IF NOT EXISTS idx_pgdas_tx_competencia
  ON empresa_pgdas_transmissao (competencia);

CREATE INDEX IF NOT EXISTS idx_pgdas_tx_transmitido
  ON empresa_pgdas_transmissao (transmitido_em DESC);

COMMENT ON TABLE empresa_pgdas_transmissao IS
  'Auditoria PGDAS-D: payload Serpro, memória e paths dos PDFs (recibo, declaração, guia DAS)';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 030: empresa_pgdas_transmissao OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
