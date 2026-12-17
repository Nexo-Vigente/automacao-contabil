/**
 * Migration 033: módulo contabilidade — plano SPED, extrato, lançamentos, períodos.
 * Executar: node migrations/033_contabilidade.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS plano_contas_referencial (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(30) NOT NULL UNIQUE,
  descricao VARCHAR(255) NOT NULL,
  tipo CHAR(2) NOT NULL,
  nivel SMALLINT NOT NULL,
  analitica BOOLEAN NOT NULL DEFAULT false,
  pai_codigo VARCHAR(30),
  versao_sped VARCHAR(20) NOT NULL DEFAULT '2025',
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS empresa_plano_conta (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  codigo VARCHAR(30) NOT NULL,
  descricao VARCHAR(255) NOT NULL,
  tipo CHAR(2) NOT NULL,
  nivel SMALLINT NOT NULL,
  analitica BOOLEAN NOT NULL DEFAULT false,
  pai_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE SET NULL,
  referencial_codigo VARCHAR(30),
  ativo BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, codigo)
);

CREATE INDEX IF NOT EXISTS idx_empresa_plano_empresa ON empresa_plano_conta (empresa_id);

CREATE TABLE IF NOT EXISTS conta_bancaria (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  banco_codigo VARCHAR(10),
  banco_nome VARCHAR(80),
  agencia VARCHAR(20),
  numero VARCHAR(30) NOT NULL,
  descricao VARCHAR(120),
  conta_plano_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE SET NULL,
  ativo BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conta_bancaria_empresa ON conta_bancaria (empresa_id);

CREATE TABLE IF NOT EXISTS periodo_contabil (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  ano SMALLINT NOT NULL,
  mes SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  status VARCHAR(20) NOT NULL DEFAULT 'aberto',
  fechado_em TIMESTAMPTZ,
  fechado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, ano, mes)
);

CREATE INDEX IF NOT EXISTS idx_periodo_contabil_empresa ON periodo_contabil (empresa_id, ano, mes);

CREATE TABLE IF NOT EXISTS lancamento (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  data DATE NOT NULL,
  historico VARCHAR(500) NOT NULL,
  documento VARCHAR(60),
  origem VARCHAR(40) NOT NULL DEFAULT 'manual',
  origem_id INTEGER,
  competencia CHAR(6),
  status VARCHAR(20) NOT NULL DEFAULT 'lancado',
  criado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lancamento_empresa_data ON lancamento (empresa_id, data DESC);
CREATE INDEX IF NOT EXISTS idx_lancamento_empresa_comp ON lancamento (empresa_id, competencia);

CREATE TABLE IF NOT EXISTS lancamento_partida (
  id SERIAL PRIMARY KEY,
  lancamento_id INTEGER NOT NULL REFERENCES lancamento(id) ON DELETE CASCADE,
  conta_id INTEGER NOT NULL REFERENCES empresa_plano_conta(id) ON DELETE RESTRICT,
  debito NUMERIC(15, 2) NOT NULL DEFAULT 0,
  credito NUMERIC(15, 2) NOT NULL DEFAULT 0,
  CHECK (debito >= 0 AND credito >= 0),
  CHECK (NOT (debito > 0 AND credito > 0))
);

CREATE INDEX IF NOT EXISTS idx_lancamento_partida_lanc ON lancamento_partida (lancamento_id);

CREATE TABLE IF NOT EXISTS extrato_movimento (
  id SERIAL PRIMARY KEY,
  conta_bancaria_id INTEGER NOT NULL REFERENCES conta_bancaria(id) ON DELETE CASCADE,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  data DATE NOT NULL,
  valor NUMERIC(15, 2) NOT NULL,
  tipo CHAR(1) NOT NULL CHECK (tipo IN ('C', 'D')),
  descricao VARCHAR(500),
  id_externo VARCHAR(120),
  arquivo_origem VARCHAR(255),
  status VARCHAR(20) NOT NULL DEFAULT 'pendente',
  conta_debito_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE SET NULL,
  conta_credito_id INTEGER REFERENCES empresa_plano_conta(id) ON DELETE SET NULL,
  lancamento_id INTEGER REFERENCES lancamento(id) ON DELETE SET NULL,
  importado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (conta_bancaria_id, id_externo)
);

CREATE INDEX IF NOT EXISTS idx_extrato_mov_empresa_data ON extrato_movimento (empresa_id, data);
CREATE INDEX IF NOT EXISTS idx_extrato_mov_status ON extrato_movimento (empresa_id, status);

CREATE TABLE IF NOT EXISTS regra_classificacao_extrato (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome VARCHAR(120),
  padrao VARCHAR(255) NOT NULL,
  conta_debito_codigo VARCHAR(30),
  conta_credito_codigo VARCHAR(30),
  prioridade SMALLINT NOT NULL DEFAULT 100,
  ativo BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regra_classif_empresa ON regra_classificacao_extrato (empresa_id, prioridade);

COMMENT ON TABLE plano_contas_referencial IS 'Plano de contas referencial SPED (seed global)';
COMMENT ON TABLE empresa_plano_conta IS 'Plano de contas ativo por empresa (cópia do referencial + customizações)';
COMMENT ON TABLE extrato_movimento IS 'Movimentos importados de OFX/XLSX antes do lançamento contábil';
`;

async function seedReferencial(client) {
  const jsonPath = path.join(__dirname, '..', '..', 'data', 'contabilidade', 'plano_referencial_sped.json');
  const contas = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  let inseridos = 0;
  for (const c of contas) {
    const r = await client.query(
      `INSERT INTO plano_contas_referencial (codigo, descricao, tipo, nivel, analitica, pai_codigo)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (codigo) DO NOTHING
       RETURNING id`,
      [c.codigo, c.descricao, c.tipo, c.nivel, !!c.analitica, c.pai || null]
    );
    if (r.rowCount) inseridos += 1;
  }
  return inseridos;
}

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    const inseridos = await seedReferencial(client);
    console.log(`Migration 033: contabilidade OK — ${inseridos} contas referenciais inseridas`);
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
