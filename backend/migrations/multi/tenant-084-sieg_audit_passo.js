/**
 * Trilha de auditoria SIEG, passo a passo por empresa.
 *
 * Cada chamada à API / decisão do motor (contar, baixar página, classificar,
 * importar, fase 2, gate, preview) vira uma linha. Pedido + resposta em JSONB
 * — sem XML completo (só metadados / contagens).
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-084-sieg_audit_passo.js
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
CREATE TABLE IF NOT EXISTS sieg_audit_passo (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL,
  correlation_id TEXT,
  user_id INT,
  passo TEXT NOT NULL,
  ordem INT NOT NULL DEFAULT 0,
  sentido TEXT,
  tipo_xml INT,
  pedido JSONB,
  resposta JSONB,
  decisao JSONB,
  ok BOOLEAN NOT NULL DEFAULT TRUE,
  mensagem TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sieg_audit_empresa_criado
  ON sieg_audit_passo (empresa_id, criado_em DESC);

CREATE INDEX IF NOT EXISTS idx_sieg_audit_job
  ON sieg_audit_passo (job_id);

CREATE INDEX IF NOT EXISTS idx_sieg_audit_empresa_job
  ON sieg_audit_passo (empresa_id, job_id);
`;

async function main() {
  const { database, pool } = poolDoAlvo();
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log(`  ✅ tenant-084-sieg_audit_passo em ${database}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
