/**
 * Migration 013: snapshot do CPS (formulário + último texto) por empresa.
 * Campo TEXT criptografado em repouso (lista empresas em encryptFields).
 *
 * Executar: node migrations/013_empresa_cps_snapshot.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresas
  ADD COLUMN IF NOT EXISTS cps_snapshot TEXT;
COMMENT ON COLUMN empresas.cps_snapshot IS 'JSON criptografado: v, updated_at, draft (form CPS), contract_text';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Coluna empresas.cps_snapshot criada/verificada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
