/**
 * Migration 023: situação da nota (ativa / cancelada).
 * Executar: node migrations/023_faturamento_situacao.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_faturamento_notas
  ADD COLUMN IF NOT EXISTS situacao VARCHAR(16) NOT NULL DEFAULT 'ativa'
  CHECK (situacao IN ('ativa', 'cancelada'));

CREATE INDEX IF NOT EXISTS idx_fat_notas_situacao
  ON empresa_faturamento_notas (empresa_id, situacao, competencia);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Coluna situacao adicionada em empresa_faturamento_notas.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
