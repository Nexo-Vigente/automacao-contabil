/**
 * Faturamento: coluna sentido emitida|tomada (receita vs serviço/comércio tomado).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

async function run() {
  try {
    await pool.query(`
      ALTER TABLE empresa_faturamento_notas
        ADD COLUMN IF NOT EXISTS sentido VARCHAR(10) NOT NULL DEFAULT 'emitida'
    `);
    await pool.query(`
      ALTER TABLE empresa_faturamento_notas
        DROP CONSTRAINT IF EXISTS empresa_faturamento_notas_sentido_check
    `);
    await pool.query(`
      ALTER TABLE empresa_faturamento_notas
        ADD CONSTRAINT empresa_faturamento_notas_sentido_check
        CHECK (sentido IN ('emitida', 'tomada'))
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_fat_notas_empresa_sentido_comp
        ON empresa_faturamento_notas (empresa_id, sentido, competencia)
    `);
    console.log("Coluna sentido (emitida|tomada) em empresa_faturamento_notas.");
  } finally {
    await pool.end();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
