/**
 * Migration 033: documentação auditoria LP — arquivo + texto extraído no JSONB.
 * Executar: node migrations/033_lp_auditoria_conteudo.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
COMMENT ON COLUMN empresa_obrigacao_entrega.arquivos IS
  'Comprovantes LP: path em storage/lp + conteudoBase64 + textoExtraido + validacao (auditoria MIT/EFD/ISS)';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 033: lp auditoria conteudo OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
