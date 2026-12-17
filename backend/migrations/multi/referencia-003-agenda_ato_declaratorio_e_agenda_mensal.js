/**
 * Migration 003: tabelas da Agenda Tributária (ato declaratório + obrigações mensais).
 * Remove tabelas antigas da agenda (se existirem) e cria ato_declaratorio e agenda_mensal.
 *
 * Executar: node migrations/003_agenda_ato_declaratorio_e_agenda_mensal.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
-- Limpeza: remove tabelas antigas da agenda (se existirem)
DROP TABLE IF EXISTS agenda_item;
DROP TABLE IF EXISTS agenda_month;

-- Recria ato_declaratorio e agenda_mensal (drop + create)
DROP TABLE IF EXISTS agenda_mensal;
DROP TABLE IF EXISTS ato_declaratorio;

-- ---------------------------------------------------------------------------
-- Ato Declaratório Executivo (CORAT) – um registro por ano/mês
-- ---------------------------------------------------------------------------
CREATE TABLE ato_declaratorio (
  id SERIAL PRIMARY KEY,
  year SMALLINT NOT NULL,
  month SMALLINT NOT NULL,
  url TEXT NOT NULL,
  document_ref VARCHAR(100),
  conteudo_texto TEXT,
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (year, month)
);

-- ---------------------------------------------------------------------------
-- Agenda mensal – colunas do xlsx Receita (uma linha por obrigação)
-- ---------------------------------------------------------------------------
CREATE TABLE agenda_mensal (
  id SERIAL PRIMARY KEY,
  year SMALLINT NOT NULL,
  month SMALLINT NOT NULL,
  dia_vencimento VARCHAR(80),
  codigo_receita VARCHAR(20),
  grupo_tributo VARCHAR(120),
  descricao TEXT,
  periodo_apuracao TEXT,
  periodicidade VARCHAR(50),
  documento_arrecadacao VARCHAR(80),
  categoria_declaracao VARCHAR(120),
  origem_escrituracao VARCHAR(120),
  fundamentacao_legal TEXT,
  fundamentacao_legal_url TEXT,
  data_entrega DATE,
  anexo_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Índices
CREATE INDEX IF NOT EXISTS idx_ato_declaratorio_year_month ON ato_declaratorio(year, month);
CREATE INDEX IF NOT EXISTS idx_agenda_mensal_year_month ON agenda_mensal(year, month);
CREATE INDEX IF NOT EXISTS idx_agenda_mensal_data_entrega ON agenda_mensal(data_entrega);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabelas ato_declaratorio e agenda_mensal criadas.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
