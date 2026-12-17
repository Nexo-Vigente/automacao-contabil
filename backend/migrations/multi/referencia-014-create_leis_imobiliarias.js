/**
 * Migration 014: cria tabela de leis imobiliarias para estudo interno.
 *
 * Executar: node migrations/014_create_leis_imobiliarias.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS leis_imobiliarias (
  id SERIAL PRIMARY KEY,
  tipo VARCHAR(30) NOT NULL,              -- LEI, DECRETO, LC, CC, CLT
  numero VARCHAR(50) NOT NULL,            -- Ex.: 6.530
  ano INTEGER NOT NULL,                   -- Ex.: 1978
  titulo TEXT NOT NULL,
  orgao VARCHAR(50) DEFAULT 'PLANALTO',
  url_origem TEXT NOT NULL,
  conteudo_texto TEXT,                    -- texto integral para editor/busca
  status_download VARCHAR(30) NOT NULL DEFAULT 'PENDENTE',
  downloaded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_leis_imobiliarias_tipo_numero_ano
  ON leis_imobiliarias(tipo, numero, ano);

CREATE INDEX IF NOT EXISTS idx_leis_imobiliarias_status
  ON leis_imobiliarias(status_download);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela leis_imobiliarias criada/verificada com sucesso.');
  } catch (err) {
    console.error('Erro na migration 014:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
