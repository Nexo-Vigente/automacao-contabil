/**
 * Registro de importação de faturamento confirmada por empresa + competência.
 * Obrigatório antes de apurar LP (mesmo mês zerado).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_faturamento_importacao (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  competencia CHAR(6) NOT NULL,
  cnpj_validado VARCHAR(14) NOT NULL,
  origem VARCHAR(24) NOT NULL,
  qtd_notas INTEGER NOT NULL DEFAULT 0,
  total_servico NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_iss NUMERIC(15,2),
  nome_arquivo TEXT,
  trailer_quantidade INTEGER,
  trailer_valor NUMERIC(15,2),
  header_data_inicio DATE,
  header_data_fim DATE,
  metadados JSONB NOT NULL DEFAULT '{}'::jsonb,
  confirmado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, competencia)
);

CREATE INDEX IF NOT EXISTS idx_fat_import_empresa_comp
  ON empresa_faturamento_importacao (empresa_id, competencia);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela empresa_faturamento_importacao criada/verificada.');
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
