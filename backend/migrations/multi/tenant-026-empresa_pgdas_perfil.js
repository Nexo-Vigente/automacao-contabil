/**
 * Migration 026: Perfil PGDAS por empresa (consultor IA — mapa nota → idAtividade).
 * Uso: node migrations/026_empresa_pgdas_perfil.js
 */
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_pgdas_perfil (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resumo TEXT,
  estudo_ia TEXT,
  estudo_ia_json JSONB DEFAULT '{}'::jsonb,
  gerado_em TIMESTAMPTZ,
  confirmado_em TIMESTAMPTZ,
  versao INTEGER NOT NULL DEFAULT 1,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id)
);

CREATE TABLE IF NOT EXISTS empresa_pgdas_linha (
  id SERIAL PRIMARY KEY,
  perfil_id INTEGER NOT NULL REFERENCES empresa_pgdas_perfil(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL DEFAULT 0,
  rotulo VARCHAR(200) NOT NULL,
  tipo_nota VARCHAR(32),
  codigos_servico JSONB DEFAULT '[]'::jsonb,
  cnaes_vinculados JSONB DEFAULT '[]'::jsonb,
  id_atividade_padrao INTEGER NOT NULL,
  id_atividade_fator_r INTEGER,
  regras JSONB DEFAULT '{}'::jsonb,
  instrucao TEXT,
  quando_usar TEXT,
  confianca VARCHAR(16),
  confirmado BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pgdas_linha_perfil ON empresa_pgdas_linha (perfil_id);

COMMENT ON TABLE empresa_pgdas_perfil IS 'Perfil PGDAS-D da empresa — estudo IA + mapa operacional (configuração única)';
COMMENT ON TABLE empresa_pgdas_linha IS 'Linhas do perfil: tipo de nota/receita → idAtividade PGDAS';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabelas empresa_pgdas_perfil / empresa_pgdas_linha criadas.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
