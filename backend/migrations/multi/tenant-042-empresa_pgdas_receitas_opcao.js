/**
 * Migration 042: Receitas brutas anteriores à opção pelo Simples (PGDAS-D).
 * Uso: node migrations/042_empresa_pgdas_receitas_opcao.js
 */
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_pgdas_receitas_opcao (
  empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ano_calendario INTEGER NOT NULL,
  linhas JSONB NOT NULL DEFAULT '[]'::jsonb,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pgdas_receitas_opcao_ano ON empresa_pgdas_receitas_opcao (ano_calendario);

COMMENT ON TABLE empresa_pgdas_receitas_opcao IS
  'Receitas brutas mensais do ano anterior à opção pelo SN — alimenta receitasBrutasAnteriores[] no PGDAS';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela empresa_pgdas_receitas_opcao criada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
