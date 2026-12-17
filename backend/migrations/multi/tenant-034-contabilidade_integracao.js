/**
 * Migration 034: índice anti-duplicata em lançamentos de integração.
 * Executar: node migrations/034_contabilidade_integracao.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_lancamento_origem_unica
  ON lancamento (empresa_id, origem, origem_id)
  WHERE origem_id IS NOT NULL AND origem <> 'manual';

COMMENT ON INDEX idx_lancamento_origem_unica IS
  'Evita duplicar lançamentos gerados por faturamento, PGDAS, apuração LP, pró-labore ou extrato';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 034: idx_lancamento_origem_unica OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
