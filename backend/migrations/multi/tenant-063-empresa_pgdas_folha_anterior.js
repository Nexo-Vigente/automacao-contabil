/**
 * Migration 063: Folha de salários dos 12 meses anteriores ao PA (FS12 / Fator R) — PGDAS-D.
 * Multi-tenant: o runner roda este script com DB_NAME = banco do tenant.
 * Executar avulso: DB_NAME=plataforma_escritorio node migrations/multi/tenant-063-empresa_pgdas_folha_anterior.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS empresa_pgdas_folha_anterior (
      empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      linhas JSONB NOT NULL DEFAULT '[]'::jsonb,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    COMMENT ON TABLE empresa_pgdas_folha_anterior IS
      'Folha de salários mensal (pró-labore + encargos) — alimenta folhasSalario[] (FS12/Fator R) no PGDAS-D';
  `);
  console.log('✅ Migration 063: tabela empresa_pgdas_folha_anterior criada');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
