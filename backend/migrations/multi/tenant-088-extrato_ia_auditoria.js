/**
 * Auditoria da classificação de extrato por IA.
 * Guarda modelo, justificativa, dúvida e momento da análise sem misturar tenants.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-088-extrato_ia_auditoria.js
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
ALTER TABLE extrato_movimento
  ADD COLUMN IF NOT EXISTS ia_modelo VARCHAR(80),
  ADD COLUMN IF NOT EXISTS ia_justificativa VARCHAR(500),
  ADD COLUMN IF NOT EXISTS ia_duvida VARCHAR(500),
  ADD COLUMN IF NOT EXISTS ia_analisado_em TIMESTAMPTZ;
`;

async function main() {
  const { database, pool } = poolDoAlvo();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query('COMMIT');
    console.log(`  ✅ tenant-088-extrato_ia_auditoria em ${database}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
