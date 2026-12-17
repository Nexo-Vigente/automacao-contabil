/**
 * Colunas contador em TEXT — blob AES não cabe em VARCHAR(11/64).
 * Executar via runner multi-tenant em cada plataforma_*.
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
  ALTER COLUMN contador_cpf TYPE TEXT USING contador_cpf::TEXT;

ALTER TABLE escritorio_responsavel
  ALTER COLUMN contador_crc TYPE TEXT USING contador_crc::TEXT;

COMMENT ON COLUMN escritorio_responsavel.contador_cpf IS
  'CPF do contador — AES-256-GCM via encryptFields (legado plano retrocompatível).';
COMMENT ON COLUMN escritorio_responsavel.contador_crc IS
  'CRC do contador — AES-256-GCM via encryptFields.';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Migration 060: escritorio_responsavel contador TEXT OK.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
