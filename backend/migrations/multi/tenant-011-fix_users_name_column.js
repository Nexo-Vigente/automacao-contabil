/**
 * Migration: Corrige coluna name da tabela users
 *
 * Problema: O campo name é criptografado antes de salvar. O resultado da
 * criptografia (iv:salt:tag:encrypted) pode exceder 255 caracteres, causando
 * erro "value too long for type character varying(255)" no login Apple.
 *
 * Solução: Alterar name para TEXT (sem limite prático).
 *
 * Uso: node migrations/011_fix_users_name_column.js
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

async function run() {
  const client = await pool.connect();
  try {
    console.log('🔧 Alterando coluna users.name para TEXT...');
    await client.query(`
      ALTER TABLE users
      ALTER COLUMN name TYPE TEXT;
    `);
    console.log('✅ Coluna users.name alterada com sucesso.');
  } catch (err) {
    console.error('❌ Erro:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
