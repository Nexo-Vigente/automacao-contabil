/**
 * Migration 056: anexos do Simples Nacional definidos manualmente (I a V).
 * Executar: node migrations/056_empresa_anexos_simples_manual.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresas
  ADD COLUMN IF NOT EXISTS anexos_simples_manual JSONB;

COMMENT ON COLUMN empresas.anexos_simples_manual IS 'Anexos SN escolhidos pelo contador (I-V). Se null, usa sugestao pelo CNAE.';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 056: anexos_simples_manual OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
