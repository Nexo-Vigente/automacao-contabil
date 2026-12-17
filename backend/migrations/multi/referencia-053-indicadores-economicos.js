/** Cache compartilhado dos indicadores econômicos oficiais do Banco Central. */
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const database = String(process.env.DB_REFERENCIA || process.env.DB_NAME || '').trim();
if (!database) {
  console.error('Preencha DB_REFERENCIA em backend/.env');
  process.exit(1);
}

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

async function up() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS indicadores_economicos_cache (
      chave TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      referencia_max DATE,
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  console.log('Migration referência 053: cache de indicadores econômicos OK.');
  await pool.end();
}

up().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
