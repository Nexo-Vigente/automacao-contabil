/**
 * Config da Reforma por empresa: anexo correto + % B2B + % insumos definidos pelo contador.
 * Fonte da verdade quando a derivação automática (CNAE/notas) é incompleta.
 * Executar: node migrations/049_empresa_reforma_config.js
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
    await client.query(`
      CREATE TABLE IF NOT EXISTS empresa_reforma_config (
        empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
        anexo VARCHAR(4),
        perc_b2b NUMERIC(5,2),
        perc_insumos NUMERIC(5,2),
        atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    console.log('Migration 049: empresa_reforma_config OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => { console.error(e); process.exit(1); });
