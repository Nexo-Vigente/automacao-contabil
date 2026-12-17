/**
 * Migration 015: adiciona colunas de estudo em leis_imobiliarias.
 *
 * Executar: node migrations/015_leis_imobiliarias_estudo_cols.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
ALTER TABLE leis_imobiliarias
  ADD COLUMN IF NOT EXISTS lido BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS comentarios JSONB NOT NULL DEFAULT '{}'::jsonb;
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Colunas lido e comentarios criadas/verificadas em leis_imobiliarias.');
  } catch (err) {
    console.error('Erro na migration 015:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
