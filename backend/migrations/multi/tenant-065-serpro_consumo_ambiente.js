/**
 * Migration 065: serpro_consumo_events.ambiente — distingue produção/trial/mock/dryrun.
 * Multi-tenant: o runner roda este script com DB_NAME = banco do tenant.
 * Executar avulso: DB_NAME=plataforma_escritorio node migrations/multi/tenant-065-serpro_consumo_ambiente.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE serpro_consumo_events
      ADD COLUMN IF NOT EXISTS ambiente VARCHAR(16) NOT NULL DEFAULT 'producao';

    CREATE INDEX IF NOT EXISTS idx_serpro_consumo_ambiente
      ON serpro_consumo_events (ambiente);
  `);
  console.log('✅ Migration 065: serpro_consumo_events.ambiente criada (producao|trial|mock|dryrun)');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
