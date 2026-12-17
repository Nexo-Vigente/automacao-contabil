/**
 * Escritório responsável — chave por escritório central (multi-tenant).
 * Auth/users migrou pra central; FK local em user_id não é mais obrigatória.
 *
 * Executar: node migrations/042_escritorio_responsavel_multitenant.js
 */
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || (console.error('Preencha DB_NAME em backend/.env'), process.exit(1)),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

const SQL = `
ALTER TABLE escritorio_responsavel
  DROP CONSTRAINT IF EXISTS escritorio_responsavel_user_id_fkey;

ALTER TABLE escritorio_responsavel
  ADD COLUMN IF NOT EXISTS escritorio_central_id INTEGER;

ALTER TABLE escritorio_responsavel
  ALTER COLUMN user_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_escritorio_responsavel_central
  ON escritorio_responsavel (escritorio_central_id)
  WHERE escritorio_central_id IS NOT NULL;

COMMENT ON COLUMN escritorio_responsavel.escritorio_central_id IS
  'ID do escritório no banco central. Um certificado Serpro por escritório.';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Migration 042: escritorio_responsavel multi-tenant OK.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
