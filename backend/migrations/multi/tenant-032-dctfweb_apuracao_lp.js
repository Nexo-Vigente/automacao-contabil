/**
 * Migration 032: campos DCTFWeb em empresa_apuracao_lp.
 * Executar: node migrations/032_dctfweb_apuracao_lp.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_apuracao_lp
  ADD COLUMN IF NOT EXISTS dctf_transmitido_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dctf_numero_recibo TEXT;
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 032: dctfweb em empresa_apuracao_lp OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
