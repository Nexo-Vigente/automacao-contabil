/**
 * Classificação — título amigável do lote (a contadora nomeia a planilha).
 *
 *   DB_NAME=plataforma_XXX node migrations/multi/tenant-086-classificacao_lote_titulo.js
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

const SQL = `
ALTER TABLE classificacao_lote
  ADD COLUMN IF NOT EXISTS titulo TEXT;

COMMENT ON COLUMN classificacao_lote.titulo IS
  'Nome amigável dado pela contadora (controle de versões). NULL = ainda sem nome.';
`;

async function main() {
  const { database, pool } = poolDoAlvo();
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log(`  ✅ tenant-086-classificacao_lote_titulo em ${database}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
