/**
 * tenant-108 — controle de contas a receber do escritório.
 *
 * Honorários recorrentes continuam vindo do CPS. Esta estrutura guarda a data
 * inicial da cobrança, títulos avulsos/parcelas e a baixa de cada vencimento.
 */
const { Pool } = require('pg');

const SQL = `
CREATE TABLE IF NOT EXISTS financeiro_cliente_config (
  empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
  inicio_mensalidade DATE,
  valor_mensal NUMERIC(14,2),
  dia_vencimento SMALLINT CHECK (dia_vencimento BETWEEN 1 AND 31),
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS financeiro_recebiveis (
  id BIGSERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  chave TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL CHECK (tipo IN ('mensalidade', 'implementacao', 'outro')),
  competencia DATE,
  vencimento DATE NOT NULL,
  descricao TEXT NOT NULL,
  valor NUMERIC(14,2) NOT NULL CHECK (valor > 0),
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'pago', 'cancelado')),
  pago_em DATE,
  valor_pago NUMERIC(14,2),
  observacao TEXT,
  origem TEXT NOT NULL DEFAULT 'manual',
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_recebiveis_vencimento
  ON financeiro_recebiveis (vencimento, status);
CREATE INDEX IF NOT EXISTS idx_fin_recebiveis_empresa
  ON financeiro_recebiveis (empresa_id);
`;

async function aplicar(pool) { await pool.query(SQL); }

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '../../../.env.local') });
  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
  });
  aplicar(pool)
    .then(() => console.log('tenant-108: contas a receber pronto'))
    .finally(() => pool.end());
}

module.exports = { aplicar };
