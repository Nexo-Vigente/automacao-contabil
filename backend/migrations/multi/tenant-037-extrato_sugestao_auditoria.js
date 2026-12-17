/**
 * Migration 037: gate de auditoria no extrato.
 * - status 'sugerido' (lançamento duvidoso aguardando confirmação do contador)
 * - motivo: por que foi sugerido / flag (ex.: "Receita sem nota fiscal")
 * - confianca: 0-100 (quão certo o sistema está)
 * Executar: node migrations/037_extrato_sugestao_auditoria.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE extrato_movimento
  ADD COLUMN IF NOT EXISTS motivo VARCHAR(160),
  ADD COLUMN IF NOT EXISTS confianca SMALLINT;

CREATE INDEX IF NOT EXISTS idx_extrato_status_sugerido
  ON extrato_movimento (empresa_id, status) WHERE status = 'sugerido';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');
    console.log('Migration 037: extrato_movimento.motivo/confianca + índice de sugeridos OK.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
