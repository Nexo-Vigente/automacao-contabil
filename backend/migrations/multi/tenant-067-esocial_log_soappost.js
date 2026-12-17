/**
 * tenant-067 — permite empresa_id NULL + colunas req/resp sizes no log SOAP (F3).
 * Multi-tenant: o runner roda este script com DB_NAME = banco do tenant.
 * Executar avulso: DB_NAME=plataforma_escritorio node migrations/multi/tenant-067-esocial_log_soappost.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE esocial_transmissao_log
      ALTER COLUMN empresa_id DROP NOT NULL;

    ALTER TABLE esocial_transmissao_log
      ADD COLUMN IF NOT EXISTS req_bytes INTEGER,
      ADD COLUMN IF NOT EXISTS resp_bytes INTEGER;
  `);
  console.log('  ✅ tenant-067-esocial_log_soappost');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
