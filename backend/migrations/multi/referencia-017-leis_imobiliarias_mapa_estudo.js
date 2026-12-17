/**
 * Migration 017: mapa de estudo gerado por IA (lei percorrida em blocos).
 *
 * Executar: node migrations/017_leis_imobiliarias_mapa_estudo.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
ALTER TABLE leis_imobiliarias
  ADD COLUMN IF NOT EXISTS mapa_estudo_texto TEXT;
ALTER TABLE leis_imobiliarias
  ADD COLUMN IF NOT EXISTS mapa_estudo_meta JSONB NOT NULL DEFAULT '{}'::jsonb;
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Colunas mapa_estudo_texto / mapa_estudo_meta adicionadas ou ja existentes.');
  } catch (err) {
    console.error('Erro na migration 017:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
