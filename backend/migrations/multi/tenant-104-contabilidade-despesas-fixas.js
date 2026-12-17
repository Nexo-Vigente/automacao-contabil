'use strict';

const SQL = `
CREATE TABLE IF NOT EXISTS contabilidade_despesa_fixa (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome VARCHAR(120) NOT NULL,
  valor NUMERIC(15,2) NOT NULL CHECK (valor > 0),
  referencial_despesa VARCHAR(32) NOT NULL DEFAULT '4.02.02.04.19',
  inicio_competencia CHAR(6) NOT NULL CHECK (inicio_competencia ~ '^[0-9]{6}$'),
  fim_competencia CHAR(6) CHECK (fim_competencia IS NULL OR fim_competencia ~ '^[0-9]{6}$'),
  dia_vencimento SMALLINT CHECK (dia_vencimento IS NULL OR dia_vencimento BETWEEN 1 AND 31),
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (fim_competencia IS NULL OR fim_competencia >= inicio_competencia)
);

CREATE INDEX IF NOT EXISTS idx_contabilidade_despesa_fixa_empresa_periodo
  ON contabilidade_despesa_fixa (empresa_id, inicio_competencia, fim_competencia)
  WHERE ativo = TRUE;

ALTER TABLE contabilidade_despesa_fixa
  ADD COLUMN IF NOT EXISTS referencial_despesa VARCHAR(32) NOT NULL DEFAULT '4.02.02.04.19';
`;

async function aplicar(pool) {
  await pool.query(SQL);
}

module.exports = { SQL, aplicar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const { getTenantPool, encerrarPools } = require('../../config/conexao');
  const dbName = process.env.DB_NAME
    || process.env[`TENANT_DB_${String(process.env.DEV_TENANT || '').toUpperCase()}`]
    || null;
  if (!dbName) throw new Error('Informe DB_NAME ou DEV_TENANT com TENANT_DB_* correspondente.');
  aplicar(getTenantPool(dbName))
    .then(() => console.log('tenant-104: despesas fixas contábeis OK'))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(encerrarPools);
}
