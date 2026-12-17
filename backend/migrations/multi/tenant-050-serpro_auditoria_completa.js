/**
 * Auditoria completa do Serpro: além dos metadados, guarda o request, a resposta e o erro
 * de CADA chamada (sucesso OU falha). Sistema contábil → tudo precisa ficar registrado.
 * Executar: node migrations/050_serpro_auditoria_completa.js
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
      ALTER TABLE serpro_consumo_events
        ADD COLUMN IF NOT EXISTS sucesso BOOLEAN,
        ADD COLUMN IF NOT EXISTS erro TEXT,
        ADD COLUMN IF NOT EXISTS request_pedido JSONB,
        ADD COLUMN IF NOT EXISTS resposta JSONB;
    `);
    console.log('Migration 050: serpro_consumo_events + request/resposta/erro/sucesso OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => { console.error(e); process.exit(1); });
