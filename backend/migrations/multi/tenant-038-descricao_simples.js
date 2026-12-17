/**
 * Migration 038: descrição leiga para extrato e lançamentos.
 * Executar: node migrations/038_descricao_simples.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE extrato_movimento
  ADD COLUMN IF NOT EXISTS descricao_simples VARCHAR(160);

ALTER TABLE lancamento
  ADD COLUMN IF NOT EXISTS descricao_simples VARCHAR(160);
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');
    console.log('Migration 038: descricao_simples em extrato_movimento e lancamento OK.');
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
