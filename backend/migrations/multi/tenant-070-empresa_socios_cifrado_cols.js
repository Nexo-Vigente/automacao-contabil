/**
 * tenant-070 — empresa_socios: nome/cpf/nis em TEXT (blob AES não cabe em VARCHAR).
 *
 * Sintoma: ao Salvar na Config (ex.: remover parcelamento), erro
 *   "value too long for type character varying(14)"
 * porque sincronizarDeQsa cifra CPF e tenta gravar em cpf VARCHAR(14).
 *
 * Executar avulso: DB_NAME=plataforma_escritorio node migrations/multi/tenant-070-empresa_socios_cifrado_cols.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE empresa_socios
      ALTER COLUMN nome TYPE TEXT USING nome::TEXT,
      ALTER COLUMN cpf TYPE TEXT USING cpf::TEXT,
      ALTER COLUMN nis TYPE TEXT USING nis::TEXT;

    COMMENT ON COLUMN empresa_socios.cpf IS
      'CPF do sócio — AES-256-GCM via encryptFields (legado plano retrocompatível).';
    COMMENT ON COLUMN empresa_socios.nis IS
      'NIS/PIS — AES-256-GCM via encryptFields.';
    COMMENT ON COLUMN empresa_socios.nome IS
      'Nome do sócio — AES-256-GCM via encryptFields.';
  `);
  console.log('  ✅ tenant-070-empresa_socios_cifrado_cols');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
