/**
 * Migration 005: tabelas CNAE (Classificação Nacional de Atividades Econômicas) 2.0.
 * Estrutura hierárquica: Seção → Divisão → Grupo → Classe → Subclasse (nível usado pela Administração Pública).
 * Dados para popular via API IBGE (servicodados.ibge.gov.br/api/v2/cnae/) ou script de carga.
 * Executar: node migrations/005_cnae_tabelas.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { poolReferencia: pool } = require('../../config/database');

const SQL = `
-- 1. Seções (21 categorias, código alfabético 1 dígito: A, B, C, ...)
CREATE TABLE IF NOT EXISTS cnae_secoes (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(2) NOT NULL UNIQUE,
  descricao TEXT NOT NULL,
  observacoes TEXT
);

-- 2. Divisões (87 categorias, código numérico 2 dígitos)
CREATE TABLE IF NOT EXISTS cnae_divisoes (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(10) NOT NULL,
  descricao TEXT NOT NULL,
  observacoes TEXT,
  secao_id INTEGER NOT NULL REFERENCES cnae_secoes(id) ON DELETE CASCADE,
  UNIQUE(codigo, secao_id)
);

-- 3. Grupos (285 categorias, código numérico 3 dígitos)
CREATE TABLE IF NOT EXISTS cnae_grupos (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(15) NOT NULL,
  descricao TEXT NOT NULL,
  observacoes TEXT,
  divisao_id INTEGER NOT NULL REFERENCES cnae_divisoes(id) ON DELETE CASCADE,
  UNIQUE(codigo, divisao_id)
);

-- 4. Classes (673 categorias, código 4 dígitos + DV)
CREATE TABLE IF NOT EXISTS cnae_classes (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(20) NOT NULL,
  descricao TEXT NOT NULL,
  observacoes TEXT,
  grupo_id INTEGER NOT NULL REFERENCES cnae_grupos(id) ON DELETE CASCADE,
  UNIQUE(codigo, grupo_id)
);

-- 5. Subclasses (c. 1301 categorias – nível para cadastros e Administração Pública, código 7 dígitos)
CREATE TABLE IF NOT EXISTS cnae_subclasses (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(30) NOT NULL UNIQUE,
  descricao TEXT NOT NULL,
  observacoes TEXT,
  classe_id INTEGER NOT NULL REFERENCES cnae_classes(id) ON DELETE CASCADE
);

-- Índices para busca por texto (mecanismo de pesquisa)
CREATE INDEX IF NOT EXISTS idx_cnae_subclasses_descricao ON cnae_subclasses(descricao);
CREATE INDEX IF NOT EXISTS idx_cnae_subclasses_codigo ON cnae_subclasses(codigo);
CREATE INDEX IF NOT EXISTS idx_cnae_subclasses_classe_id ON cnae_subclasses(classe_id);

CREATE INDEX IF NOT EXISTS idx_cnae_classes_descricao ON cnae_classes(descricao);
CREATE INDEX IF NOT EXISTS idx_cnae_classes_grupo_id ON cnae_classes(grupo_id);

CREATE INDEX IF NOT EXISTS idx_cnae_grupos_descricao ON cnae_grupos(descricao);
CREATE INDEX IF NOT EXISTS idx_cnae_grupos_divisao_id ON cnae_grupos(divisao_id);

CREATE INDEX IF NOT EXISTS idx_cnae_divisoes_descricao ON cnae_divisoes(descricao);
CREATE INDEX IF NOT EXISTS idx_cnae_divisoes_secao_id ON cnae_divisoes(secao_id);

CREATE INDEX IF NOT EXISTS idx_cnae_secoes_descricao ON cnae_secoes(descricao);

-- Suporte a busca por similaridade (opcional; exige extensão pg_trgm)
-- CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- CREATE INDEX IF NOT EXISTS idx_cnae_subclasses_descricao_trgm ON cnae_subclasses USING gin(descricao gin_trgm_ops);
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabelas CNAE (secoes, divisoes, grupos, classes, subclasses) criadas com sucesso.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
