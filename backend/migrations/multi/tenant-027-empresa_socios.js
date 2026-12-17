/**
 * Migration 027: Sócios da empresa com dados e-Social (pró-labore).
 * Uso: node migrations/027_empresa_socios.js
 */
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_socios (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL DEFAULT 0,
  nome VARCHAR(255) NOT NULL DEFAULT '',
  cpf VARCHAR(14),
  qualificacao VARCHAR(120),
  data_entrada DATE,
  pais VARCHAR(64) DEFAULT 'BRASIL',
  ativo_esocial BOOLEAN NOT NULL DEFAULT FALSE,
  pro_labore_mensal NUMERIC(12,2),
  data_inicio_esocial DATE,
  nis VARCHAR(11),
  cbo VARCHAR(6),
  categoria_esocial VARCHAR(3) DEFAULT '722',
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, ordem)
);

CREATE INDEX IF NOT EXISTS idx_empresa_socios_empresa ON empresa_socios (empresa_id);

COMMENT ON TABLE empresa_socios IS 'Sócios da empresa — espelho QSA + campos e-Social (S-2300 / S-1200 pró-labore)';
COMMENT ON COLUMN empresa_socios.categoria_esocial IS 'Código categoria trabalhador e-Social (ex.: 722 diretor sem FGTS)';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela empresa_socios criada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
