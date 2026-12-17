/**
 * Migration 046: alíquota de ISS por empresa (Lucro Presumido).
 * A alíquota municipal de ISS varia por cidade/atividade (ex.: São Paulo construção 5%,
 * Caraguatatuba serviços 2%). NULL = não cadastrada → usa o padrão (ALIQUOTA_ISS_PADRAO).
 * Guardada em decimal: 0.0500 = 5%, 0.0200 = 2%.
 *
 * Executar: node migrations/046_empresa_iss_aliquota.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresas
  ADD COLUMN IF NOT EXISTS iss_aliquota NUMERIC(6,4);
COMMENT ON COLUMN empresas.iss_aliquota IS 'Alíquota de ISS municipal da empresa (decimal: 0.05 = 5%). NULL = usa padrão.';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Coluna empresas.iss_aliquota criada/verificada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
