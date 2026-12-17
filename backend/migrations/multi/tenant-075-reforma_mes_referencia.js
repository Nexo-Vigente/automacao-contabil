/**
 * tenant-075 — mês de referência manual na Reforma.
 * NULL = automático (último mês por anexo).
 * AAAAMM = override do contador (ex.: 202605).
 *
 * Executar (honra DB_NAME):
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-075-reforma_mes_referencia.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { getTenantPool, obterPoolTenantPadrao } = require('../../config/conexao');

const pool = process.env.DB_NAME
  ? getTenantPool(process.env.DB_NAME)
  : obterPoolTenantPadrao();

async function run() {
  try {
    await pool.query(`
      ALTER TABLE empresa_reforma_config
        ADD COLUMN IF NOT EXISTS mes_referencia VARCHAR(6) NULL;
    `);
    try {
      await pool.query(`
        COMMENT ON COLUMN empresa_reforma_config.mes_referencia IS
          'AAAAMM escolhido pelo contador para a base mensal do PDF. NULL = automático, o último mês por anexo.';
      `);
    } catch (_) { /* comment opcional */ }
    console.log(
      `  ✅ tenant-075-reforma_mes_referencia em ${process.env.DB_NAME || 'DEV_TENANT'}`,
    );
  } finally {
    await pool.end();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
