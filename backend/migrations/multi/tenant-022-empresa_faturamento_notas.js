/**
 * Migration 022: notas / lançamentos de faturamento por empresa (import XML ou manual).
 * Executar: node migrations/022_empresa_faturamento_notas.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_faturamento_notas (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  competencia CHAR(6) NOT NULL,
  origem VARCHAR(16) NOT NULL DEFAULT 'xml' CHECK (origem IN ('xml', 'manual')),
  numero_nfse VARCHAR(64),
  chave_acesso VARCHAR(60),
  data_emissao DATE,
  data_competencia DATE,
  tomador_doc VARCHAR(14),
  tomador_nome TEXT,
  descricao_servico TEXT,
  valor_servico NUMERIC(15,2) NOT NULL DEFAULT 0,
  valor_iss NUMERIC(15,2),
  valor_liquido NUMERIC(15,2),
  aliquota_iss NUMERIC(8,4),
  codigo_servico VARCHAR(32),
  xml_conteudo TEXT,
  dados_parseados JSONB DEFAULT '{}'::jsonb,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fat_notas_empresa_comp
  ON empresa_faturamento_notas (empresa_id, competencia);

CREATE INDEX IF NOT EXISTS idx_fat_notas_empresa_emissao
  ON empresa_faturamento_notas (empresa_id, data_emissao DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fat_notas_chave_unica
  ON empresa_faturamento_notas (empresa_id, chave_acesso)
  WHERE chave_acesso IS NOT NULL AND chave_acesso <> '';

COMMENT ON TABLE empresa_faturamento_notas IS 'Faturamento mensal: NFS-e importadas (XML) ou lançamentos manuais por empresa';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela empresa_faturamento_notas criada/verificada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
