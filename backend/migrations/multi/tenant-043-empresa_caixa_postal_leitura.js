/**
 * Migration 043: leitura de mensagens da Caixa Postal RFB (controle local p/ gate e-CAC).
 * Executar: node migrations/043_empresa_caixa_postal_leitura.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_caixa_postal_leitura (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  isn VARCHAR(20) NOT NULL,
  lida_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(empresa_id, isn)
);

CREATE INDEX IF NOT EXISTS idx_caixa_postal_leitura_empresa
  ON empresa_caixa_postal_leitura (empresa_id);
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 043: empresa_caixa_postal_leitura OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
