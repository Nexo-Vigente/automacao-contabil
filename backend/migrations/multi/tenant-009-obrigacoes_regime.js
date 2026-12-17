/**
 * Migration 009: Obrigações acessórias por regime e vínculo por empresa.
 * Executar: node migrations/009_obrigacoes_regime.js
 * Depois: node scripts/seed-obrigacoes-regime.js (popular a partir dos JSONs)
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS obrigacoes_regime (
    id SERIAL PRIMARY KEY,
    regime VARCHAR(30) NOT NULL,
    codigo VARCHAR(50) NOT NULL,
    nome VARCHAR(200) NOT NULL,
    quando_se_aplica TEXT,
    periodicidade VARCHAR(30),
    prazo TEXT,
    sistema TEXT,
    documento_arrecadacao VARCHAR(100),
    fonte TEXT,
    fonte_url TEXT,
    tipo VARCHAR(20) NOT NULL DEFAULT 'federal',
    ordem_exibicao INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(regime, codigo)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_obrigacoes_regime_regime ON obrigacoes_regime(regime)`,
  `CREATE INDEX IF NOT EXISTS idx_obrigacoes_regime_tipo ON obrigacoes_regime(tipo)`,
  `CREATE TABLE IF NOT EXISTS empresa_obrigacoes (
    id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    obrigacao_id INTEGER NOT NULL REFERENCES obrigacoes_regime(id) ON DELETE CASCADE,
    ativo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(empresa_id, obrigacao_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_empresa_obrigacoes_empresa ON empresa_obrigacoes(empresa_id)`,
  `CREATE INDEX IF NOT EXISTS idx_empresa_obrigacoes_obrigacao ON empresa_obrigacoes(obrigacao_id)`,
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const sql of STATEMENTS) {
      await client.query(sql);
    }
    await client.query('COMMIT');
    console.log('✅ Migration 009: tabelas obrigacoes_regime e empresa_obrigacoes criadas.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    client.release();
    pool.end();
  }
}

run();
