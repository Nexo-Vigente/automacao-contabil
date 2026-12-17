/**
 * Migration 012: adiciona coluna origem_aba em agenda_mensal.
 * Valores: 'tributos' (aba Tributos) | 'declaracoes' (aba Declarações).
 * Permite trazer também os dados da segunda aba da planilha da Receita Federal.
 *
 * Executar: node migrations/012_agenda_origem_aba.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
ALTER TABLE agenda_mensal
  ADD COLUMN IF NOT EXISTS origem_aba VARCHAR(30) DEFAULT 'tributos';
COMMENT ON COLUMN agenda_mensal.origem_aba IS 'Aba da planilha: tributos | declaracoes';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Coluna agenda_mensal.origem_aba criada/verificada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
