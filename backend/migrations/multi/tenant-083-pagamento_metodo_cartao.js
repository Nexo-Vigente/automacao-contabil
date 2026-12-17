/**
 * Expande pagamento_metodo: pix | boleto | cartao.
 * Idempotente — DBs que já rodaram 082 com só pix|boleto precisam desta.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-083-pagamento_metodo_cartao.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');

function poolDoAlvo() {
  const slug = String(process.env.DEV_TENANT || '').trim().toLowerCase();
  const database = String(process.env.DB_NAME || '').trim() || (slug ? `plataforma_${slug}` : '');
  if (!database) {
    console.error('Preencha DB_NAME ou DEV_TENANT em backend/.env');
    process.exit(1);
  }
  return {
    database,
    pool: new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
      database,
      max: 2,
    }),
  };
}

async function up(pool) {
  await pool.query(`
    ALTER TABLE escritorio_responsavel
      ADD COLUMN IF NOT EXISTS pagamento_metodo TEXT NOT NULL DEFAULT 'pix';

    ALTER TABLE escritorio_responsavel
      DROP CONSTRAINT IF EXISTS escritorio_responsavel_pagamento_metodo_chk;

    ALTER TABLE escritorio_responsavel
      ADD CONSTRAINT escritorio_responsavel_pagamento_metodo_chk
      CHECK (pagamento_metodo IN ('pix', 'boleto', 'cartao'));

    COMMENT ON COLUMN escritorio_responsavel.pagamento_metodo IS
      'Como o escritório recebe mensalidade nos PDFs/CPS: pix | boleto | cartao. Se pix, usa pix_chave.';
  `);
}

async function run() {
  const { database, pool } = poolDoAlvo();
  try {
    await up(pool);
    console.log(`Migration 083: pagamento_metodo aceita cartao OK em ${database}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { up, run };
