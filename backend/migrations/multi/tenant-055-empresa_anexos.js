/**
 * Migration 055: anexos gerais por empresa (contratos, comprovantes, documentação).
 * Executar: node migrations/055_empresa_anexos.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_anexos (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  nome_arquivo VARCHAR(255) NOT NULL,
  mime_type VARCHAR(128),
  tamanho_bytes INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL,
  descricao VARCHAR(500),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_empresa_anexos_empresa
  ON empresa_anexos (empresa_id, criado_em DESC);

COMMENT ON TABLE empresa_anexos IS 'Documentos gerais anexados ao cadastro da empresa (PDF, imagens, planilhas)';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 055: empresa_anexos OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
