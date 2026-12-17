/**
 * Faturamento: permitir origem 'adn' nas notas.
 *
 * O importador ADN grava nota com origem='adn', mas o CHECK constraint
 * de `empresa_faturamento_notas.origem` só aceitava 'xml'/'manual'/'pgdas'. A nota
 * violava a constraint, a gravação falhava e o mês era marcado zerado por engano.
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
         CHECK (origem IN ('xml', 'manual', 'pgdas', 'adn'))`
    );
    console.log("Constraint origem atualizada: xml, manual, pgdas, adn.");
  } finally {
    await pool.end();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
