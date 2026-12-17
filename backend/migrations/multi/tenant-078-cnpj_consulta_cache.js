/**
 * tenant-078 — cache de consulta CNPJ (BrasilAPI) para Reforma (tomadores/fornecedores).
 * Evita bater na API a cada geração de PDF: 1ª vez consulta e grava; depois reusa.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-078-cnpj_consulta_cache.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { getTenantPool, obterPoolTenantPadrao } = require('../../config/conexao');

const pool = process.env.DB_NAME
  ? getTenantPool(process.env.DB_NAME)
  : obterPoolTenantPadrao();

async function run() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS cnpj_consulta_cache (
        cnpj VARCHAR(14) PRIMARY KEY,
        codigo_natureza_juridica INTEGER,
        opcao_pelo_simples BOOLEAN,
        opcao_pelo_mei BOOLEAN,
        regime_tributario JSONB,
        ok BOOLEAN NOT NULL DEFAULT TRUE,
        fonte VARCHAR(32) NOT NULL DEFAULT 'brasilapi',
        consultado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      COMMENT ON TABLE cnpj_consulta_cache IS
        'Cache Reforma: natureza/regime CNPJ (BrasilAPI). Só grava consulta OK; falha não persiste para permitir retry.';
    `);
    console.log(
      `  ✅ tenant-078-cnpj_consulta_cache em ${process.env.DB_NAME || 'DEV_TENANT'}`,
    );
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
