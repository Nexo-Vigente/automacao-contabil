/**
 * Migration 062: Bloco de notas nos cartões livres (sem empresa).
 * Executar: node migrations/062_cartoes_nota.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  await pool.query(`
    ALTER TABLE cartoes
    ADD COLUMN IF NOT EXISTS nota TEXT NOT NULL DEFAULT ''
  `);
  console.log('✅ Migration 062: coluna cartoes.nota criada');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
