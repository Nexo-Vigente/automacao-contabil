/**
 * tenant-109 — contas a pagar do escritório.
 *
 * `financeiro_despesas` guarda o compromisso (único, mensal sem fim ou parcelado).
 * `financeiro_pagamentos` guarda só o que aconteceu com cada vencimento: baixa ou
 * cancelamento. Vencimento sem linha em `financeiro_pagamentos` está em aberto.
 * Mesma lógica das mensalidades do contas a receber (tenant-108).
 */
const { Pool } = require('pg');

const SQL = `
CREATE TABLE IF NOT EXISTS financeiro_despesas (
  id BIGSERIAL PRIMARY KEY,
  descricao TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'empresa'
    CHECK (categoria IN ('empresa', 'tributo', 'parcelamento', 'cartao', 'pessoal', 'outro')),
  valor NUMERIC(14,2) NOT NULL CHECK (valor > 0),
  recorrente BOOLEAN NOT NULL DEFAULT TRUE,
  primeiro_vencimento DATE NOT NULL,
  dia_definido BOOLEAN NOT NULL DEFAULT TRUE,
  parcela_inicial INTEGER CHECK (parcela_inicial IS NULL OR parcela_inicial >= 1),
  parcela_final INTEGER CHECK (parcela_final IS NULL OR parcela_final >= 1),
  total_parcelas INTEGER CHECK (total_parcelas IS NULL OR total_parcelas >= 1),
  observacao TEXT,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (parcela_final IS NULL OR parcela_inicial IS NULL OR parcela_final >= parcela_inicial)
);

CREATE TABLE IF NOT EXISTS financeiro_pagamentos (
  id BIGSERIAL PRIMARY KEY,
  despesa_id BIGINT NOT NULL REFERENCES financeiro_despesas(id) ON DELETE CASCADE,
  chave TEXT NOT NULL UNIQUE,
  vencimento DATE NOT NULL,
  valor NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pago', 'cancelado')),
  pago_em DATE,
  valor_pago NUMERIC(14,2),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_pagamentos_despesa
  ON financeiro_pagamentos (despesa_id);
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
    .then(() => console.log('tenant-109: contas a pagar pronto'))
    .finally(() => pool.end());
}

module.exports = { aplicar };
