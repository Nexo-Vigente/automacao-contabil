/**
 * Blocos do treinamento: trecho da lei + inventário IA por lote (para validar e refinar tese).
 * Executar: node migrations/020_leis_imobiliarias_treinamento_blocos.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS leis_imobiliarias_treinamento_blocos (
  id SERIAL PRIMARY KEY,
  treinamento_id INTEGER NOT NULL REFERENCES leis_imobiliarias_treinamentos(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL,
  ref_titulo TEXT,
  bloco_ids TEXT NOT NULL DEFAULT '',
  texto_norma TEXT NOT NULL,
  texto_ia_original TEXT NOT NULL,
  texto_ia_atual TEXT NOT NULL,
  notas TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(treinamento_id, ordem)
);

CREATE INDEX IF NOT EXISTS idx_treino_blocos_treinamento
  ON leis_imobiliarias_treinamento_blocos(treinamento_id, ordem);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela leis_imobiliarias_treinamento_blocos OK.');
  } catch (err) {
    console.error('Erro migration 020:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
