/**
 * Migration 031: arquivos de auditoria LP + fechamento da apuração.
 * Executar: node migrations/031_lp_entrega_auditoria.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_obrigacao_entrega
  ADD COLUMN IF NOT EXISTS arquivos JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE empresa_apuracao_lp
  ADD COLUMN IF NOT EXISTS fechado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS manifesto_entrega JSONB;

COMMENT ON COLUMN empresa_obrigacao_entrega.arquivos IS
  'Paths dos comprovantes em storage/lp (recibo MIT, EFD, guia ISS, e-Social)';
COMMENT ON COLUMN empresa_apuracao_lp.fechado_em IS
  'Apuração fechada após uploads de auditoria validados';
COMMENT ON COLUMN empresa_apuracao_lp.manifesto_entrega IS
  'Manifesto para envio futuro por e-mail (guias e declarações)';
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 031: lp entrega auditoria OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
