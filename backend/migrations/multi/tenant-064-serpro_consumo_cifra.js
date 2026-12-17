/**
 * Migration 064: serpro_consumo_events — colunas request_pedido/resposta JSONB → TEXT
 * para armazenar payload cifrado (AES-256-GCM), consistente com serpro_cache.payload.
 * Multi-tenant: o runner roda este script com DB_NAME = banco do tenant.
 * Executar avulso: DB_NAME=plataforma_escritorio node migrations/multi/tenant-064-serpro_consumo_cifra.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE serpro_consumo_events
      ALTER COLUMN request_pedido TYPE TEXT USING request_pedido::text,
      ALTER COLUMN resposta       TYPE TEXT USING resposta::text;
  `);
  console.log('✅ Migration 064: serpro_consumo_events request_pedido/resposta → TEXT (cifra AES)');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
