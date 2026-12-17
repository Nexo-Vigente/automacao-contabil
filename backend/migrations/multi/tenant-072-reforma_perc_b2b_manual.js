/**
 * tenant-072 — override manual do % B2B na Reforma (termômetro do contador).
 * Sem esta flag, as notas sempre ganham de perc_b2b salvo → PDF ignora o slider.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE empresa_reforma_config
      ADD COLUMN IF NOT EXISTS perc_b2b_manual BOOLEAN NOT NULL DEFAULT false;

    COMMENT ON COLUMN empresa_reforma_config.perc_b2b_manual IS
      'true = contador fixou % B2B no termômetro (PDF/simulação usam perc_b2b; não o Auto das notas).';
  `);
  console.log('  ✅ tenant-072-reforma_perc_b2b_manual');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
