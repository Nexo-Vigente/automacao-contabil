/**
 * Estágio da norma/proposição: separa "o que passou" (virou lei) do "o que está proposto"
 * (em tramitação). Usado na aba Leis do jornal.
 * Executar: node migrations/052_noticias_estagio.js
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

async function up() {
  const client = await pool.connect();
  try {
    await client.query(`ALTER TABLE noticias ADD COLUMN IF NOT EXISTS estagio TEXT;`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_noticias_estagio ON noticias (estagio);`);
    console.log('Migration 052: noticias.estagio OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => { console.error(e); process.exit(1); });
