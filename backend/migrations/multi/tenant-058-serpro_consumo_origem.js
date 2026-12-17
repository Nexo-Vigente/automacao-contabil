/**
 * Adiciona `origem` em serpro_consumo_events: DE ONDE veio cada chamada Serpro
 * (rota HTTP + método, ou tool do Consultor). Torna o ledger 100% rastreável —
 * fim do "não sei qual botão disparou".
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE serpro_consumo_events
  ADD COLUMN IF NOT EXISTS origem VARCHAR(120);

CREATE INDEX IF NOT EXISTS idx_serpro_consumo_origem
  ON serpro_consumo_events (origem);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('serpro_consumo_events.origem criada/verificada.');
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
