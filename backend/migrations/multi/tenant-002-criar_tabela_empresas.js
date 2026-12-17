/**
 * Migration 002: cria a tabela empresas (dados cadastrais completos + tributação).
 * Executar após 001: node migrations/002_criar_tabela_empresas.js
 * Para recriar: DROP TABLE IF EXISTS empresas CASCADE; depois rodar este script.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
-- ============================================
-- TABELA: empresas
-- ============================================
CREATE TABLE IF NOT EXISTS empresas (
  id SERIAL PRIMARY KEY,
  cnpj VARCHAR(14) NOT NULL,  -- SEM UNIQUE (múltiplos usuários podem cadastrar)

  -- Identificação (TEXT para suportar valores criptografados)
  razao_social TEXT NOT NULL,
  nome_fantasia TEXT,
  porte TEXT,
  codigo_porte SMALLINT,
  natureza_juridica TEXT,
  codigo_natureza_juridica INTEGER,
  identificador_matriz_filial SMALLINT,
  descricao_identificador_matriz_filial TEXT,
  descricao_situacao_cadastral TEXT,
  situacao_cadastral SMALLINT,
  data_situacao_cadastral DATE,
  descricao_motivo_situacao_cadastral TEXT,
  data_inicio_atividade DATE,
  capital_social NUMERIC(18,2),
  qualificacao_do_responsavel TEXT,
  situacao_especial TEXT,
  data_situacao_especial DATE,
  nome_cidade_no_exterior TEXT,
  pais TEXT,
  codigo_pais TEXT,
  ente_federativo_responsavel TEXT,

  -- Endereço
  tipo_logradouro TEXT,
  logradouro TEXT,
  numero TEXT,
  complemento TEXT,
  bairro TEXT,
  municipio TEXT,
  codigo_municipio TEXT,
  codigo_municipio_ibge INTEGER,
  uf TEXT,
  cep TEXT,

  -- Contato
  ddd_telefone_1 TEXT,
  ddd_telefone_2 TEXT,
  ddd_fax TEXT,
  email TEXT,

  -- Atividade econômica
  cnae_fiscal INTEGER,
  cnae_fiscal_descricao TEXT,
  cnaes_secundarios JSONB,

  -- Simples Nacional / MEI
  opcao_pelo_simples BOOLEAN,
  data_opcao_simples DATE,
  data_exclusao_simples DATE,
  opcao_pelo_mei BOOLEAN,
  data_opcao_mei DATE,
  data_exclusao_mei DATE,
  regime_tributario_anos JSONB,

  -- Tributação (regime vigente; TEXT para valor criptografado)
  regime_tributario TEXT,

  -- QSA (quadro de sócios e administradores)
  qsa JSONB,

  -- Controle
  ativo BOOLEAN DEFAULT true,
  observacao TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Índices da tabela empresas
CREATE INDEX IF NOT EXISTS idx_empresas_cnpj ON empresas(cnpj);
CREATE INDEX IF NOT EXISTS idx_empresas_regime ON empresas(regime_tributario);
CREATE INDEX IF NOT EXISTS idx_empresas_ativo ON empresas(ativo);

-- ============================================
-- TABELA: user_companies
-- Vínculo entre usuários e empresas cadastradas
-- ============================================
CREATE TABLE IF NOT EXISTS user_companies (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT NOW(),
  
  -- Garante que cada usuário não vincule a mesma empresa duas vezes
  UNIQUE(user_id, empresa_id)
);

-- Índices da tabela user_companies
CREATE INDEX IF NOT EXISTS idx_user_companies_user_id ON user_companies(user_id);
CREATE INDEX IF NOT EXISTS idx_user_companies_empresa_id ON user_companies(empresa_id);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('✅ Tabela "empresas" criada com sucesso (estrutura completa).');
    console.log('✅ Tabela "user_companies" criada com sucesso (vínculo user → empresa).');
  } catch (err) {
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
