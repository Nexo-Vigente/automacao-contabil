/**
 * fat_import_arquivo.chave_acesso era VARCHAR(44) (NF-e), mas NFS-e nacional
 * usa chave de até 50 chars (empresa_faturamento_notas já é VARCHAR(60)).
 * Sem isso o log silencia: "value too long for type character varying(44)".
 *
 * Pool explícito por DB_NAME (igual 080/082/083) — o pool compartilhado
 * ignora DB_NAME e cai no DEV_TENANT.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-081-fat_import_chave60.js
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

async function run() {
  const { database, pool } = poolDoAlvo();
  try {
    await pool.query(`
      ALTER TABLE fat_import_arquivo
        ALTER COLUMN chave_acesso TYPE VARCHAR(60)
    `);
    console.log(`OK fat_import_arquivo.chave_acesso → VARCHAR(60) em ${database}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { run };
