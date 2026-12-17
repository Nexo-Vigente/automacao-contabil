/**
 * Notificações (Telegram): registro de envios para não repetir o mesmo aviso no dia.
 * Guard "1x por dia": antes de enviar o digest diário, checa se já há linha para (tipo, referencia).
 * Executar: node migrations/048_notificacao_envios.js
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
      CREATE TABLE IF NOT EXISTS notificacao_envios (
        id BIGSERIAL PRIMARY KEY,
        tipo VARCHAR(48) NOT NULL,              -- ex.: 'digest_diario'
        referencia VARCHAR(48) NOT NULL,        -- ex.: '2026-06-18' (1 envio por dia)
        canal VARCHAR(24) NOT NULL DEFAULT 'telegram',
        detalhe JSONB,                          -- resumo do que foi enviado (auditoria)
        enviado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (tipo, referencia, canal)
      );
    `);
    console.log('Migration 048: notificacao_envios OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => {
  console.error(e);
  process.exit(1);
});
