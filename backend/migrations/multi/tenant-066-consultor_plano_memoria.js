/**
 * tenant-066 — plano_json na conversa + tabela consultor_memoria (C3/C7).
 * Multi-tenant: o runner roda este script com DB_NAME = banco do tenant.
 * Executar avulso: DB_NAME=plataforma_escritorio node migrations/multi/tenant-066-consultor_plano_memoria.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE consultor_conversas
      ADD COLUMN IF NOT EXISTS plano_json JSONB;

    CREATE TABLE IF NOT EXISTS consultor_memoria (
      id SERIAL PRIMARY KEY,
      chave VARCHAR(128) NOT NULL UNIQUE,
      valor TEXT NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  console.log('  ✅ tenant-066-consultor_plano_memoria');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
