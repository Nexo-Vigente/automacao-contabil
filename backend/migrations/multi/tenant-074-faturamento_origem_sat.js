/**
 * Faturamento: origem 'sat' (CF-e SAT modelo 59 — comércio).
 *
 * Executar avulso (honra DB_NAME — o pool shim de database.js ignora e usa DEV_TENANT):
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-074-faturamento_origem_sat.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { getTenantPool, obterPoolTenantPadrao } = require('../../config/conexao');

const pool = process.env.DB_NAME
  ? getTenantPool(process.env.DB_NAME)
  : obterPoolTenantPadrao();

async function run() {
  try {
    await pool.query(
      `ALTER TABLE empresa_faturamento_notas
         DROP CONSTRAINT IF EXISTS empresa_faturamento_notas_origem_check`
    );
    await pool.query(
      `ALTER TABLE empresa_faturamento_notas
         ADD CONSTRAINT empresa_faturamento_notas_origem_check
         CHECK (origem IN ('xml', 'manual', 'pgdas', 'adn', 'nfe', 'nfce', 'sat'))`
    );
    console.log(
      `Constraint origem atualizada: + 'sat' (CF-e SAT) em ${process.env.DB_NAME || 'DEV_TENANT'}.`,
    );
  } finally {
    await pool.end();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
