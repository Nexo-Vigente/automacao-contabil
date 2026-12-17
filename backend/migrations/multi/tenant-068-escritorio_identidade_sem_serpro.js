/**
 * tenant-068 — identidade do escritório sem Serpro obrigatório.
 *
 * Marca (razão/CNPJ/endereço) pode existir sem certificado/CK —
 * provisionamento de cliente contábil (pacote Cérebro) não exige Integra Contador.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE escritorio_responsavel
      ALTER COLUMN serpro_consumer_key_enc DROP NOT NULL,
      ALTER COLUMN serpro_consumer_secret_enc DROP NOT NULL,
      ALTER COLUMN pfx_criptografado DROP NOT NULL,
      ALTER COLUMN senha_criptografada DROP NOT NULL;

    COMMENT ON COLUMN escritorio_responsavel.serpro_consumer_key_enc IS
      'Opcional — só se o escritório usar Integra Contador. Identidade/marca não depende disso.';
  `);
  console.log('  ✅ tenant-068-escritorio_identidade_sem_serpro');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
