/**
 * tenant-069 — marca do escritório para PDFs (cabeçalho, cores, PIX, logo).
 *
 * Fonte única no banco do tenant. Sem esses dados → PDFs retornam 422.
 * Cadastro pela tela /config-escritorio (não pelo provisionar).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE escritorio_responsavel
      ADD COLUMN IF NOT EXISTS marca_linha1 TEXT,
      ADD COLUMN IF NOT EXISTS marca_linha2 TEXT,
      ADD COLUMN IF NOT EXISTS cor_primaria TEXT,
      ADD COLUMN IF NOT EXISTS cor_barra_topo TEXT,
      ADD COLUMN IF NOT EXISTS cor_accent TEXT,
      ADD COLUMN IF NOT EXISTS pix_chave TEXT,
      ADD COLUMN IF NOT EXISTS foro TEXT,
      ADD COLUMN IF NOT EXISTS logo_arquivo TEXT;

    COMMENT ON COLUMN escritorio_responsavel.marca_linha1 IS
      'Linha 1 do cabeçalho dos PDFs.';
    COMMENT ON COLUMN escritorio_responsavel.marca_linha2 IS
      'Linha 2 do cabeçalho dos PDFs.';
    COMMENT ON COLUMN escritorio_responsavel.pix_chave IS
      'Chave PIX do escritório nos contratos (nunca usar PIX de outro tenant).';
    COMMENT ON COLUMN escritorio_responsavel.logo_arquivo IS
      'Nome do arquivo em data/marca-escritorio/{slug}/ (ex.: logo.png).';
  `);
  console.log('  ✅ tenant-069-marca-escritorio');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
