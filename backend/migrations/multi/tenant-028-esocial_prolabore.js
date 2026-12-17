/**
 * Migration 028: Campos e-Social ampliados + pró-labore mensal.
 * Uso: node migrations/028_esocial_prolabore.js
 */
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_socios
  ADD COLUMN IF NOT EXISTS matricula VARCHAR(30),
  ADD COLUMN IF NOT EXISTS categoria_sefip VARCHAR(3),
  ADD COLUMN IF NOT EXISTS cod_rubrica VARCHAR(20) DEFAULT '100',
  ADD COLUMN IF NOT EXISTS nm_cargo VARCHAR(120),
  ADD COLUMN IF NOT EXISTS dados_json JSONB DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS empresa_prolabore_mensal (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  socio_id INTEGER NOT NULL REFERENCES empresa_socios(id) ON DELETE CASCADE,
  competencia CHAR(7) NOT NULL,
  valor NUMERIC(12,2),
  inss_socio NUMERIC(12,2),
  inss_patronal NUMERIC(12,2),
  irrf NUMERIC(12,2),
  liquido NUMERIC(12,2),
  status VARCHAR(32) NOT NULL DEFAULT 'rascunho',
  etapa_atual INTEGER NOT NULL DEFAULT 1,
  protocolo TEXT,
  recibo TEXT,
  observacao TEXT,
  erros JSONB DEFAULT '[]'::jsonb,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, socio_id, competencia)
);

CREATE INDEX IF NOT EXISTS idx_prolabore_comp ON empresa_prolabore_mensal (competencia);
CREATE INDEX IF NOT EXISTS idx_prolabore_empresa ON empresa_prolabore_mensal (empresa_id);

COMMENT ON TABLE empresa_prolabore_mensal IS 'Pró-labore mensal por sócio — workflow e-Social S-1200/S-1299';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Migration 028: empresa_socios ampliada + empresa_prolabore_mensal criada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
