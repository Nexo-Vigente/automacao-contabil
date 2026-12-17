/**
 * Migration 029: origem pgdas em empresa_faturamento_notas.
 * Executar: node migrations/029_faturamento_origem_pgdas.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_faturamento_notas
  DROP CONSTRAINT IF EXISTS empresa_faturamento_notas_origem_check;

ALTER TABLE empresa_faturamento_notas
  ADD CONSTRAINT empresa_faturamento_notas_origem_check
  CHECK (origem IN ('xml', 'manual', 'pgdas'));

COMMENT ON COLUMN empresa_faturamento_notas.origem IS 'xml = NFS-e; manual = lançamento; pgdas = receita declarada Serpro PGDAS-D';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Origem pgdas habilitada em empresa_faturamento_notas.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
