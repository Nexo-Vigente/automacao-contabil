/**
 * Faturamento: origem 'nfe' / 'nfce' (XML comércio — NF-e 55 / NFC-e 65 de saída).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  try {
    await pool.query(
      `ALTER TABLE empresa_faturamento_notas
         DROP CONSTRAINT IF EXISTS empresa_faturamento_notas_origem_check`
    );
    await pool.query(
      `ALTER TABLE empresa_faturamento_notas
         ADD CONSTRAINT empresa_faturamento_notas_origem_check
         CHECK (origem IN ('xml', 'manual', 'pgdas', 'adn', 'nfe', 'nfce'))`
    );
    console.log("Constraint origem atualizada: xml, manual, pgdas, adn, nfe, nfce.");
  } finally {
    await pool.end();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
