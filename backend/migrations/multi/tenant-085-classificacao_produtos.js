/**
 * Classificação de Produtos.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-085-classificacao_produtos.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');

function poolDoAlvo() {
  const slug = String(process.env.DEV_TENANT || '').trim().toLowerCase();
  const database = String(process.env.DB_NAME || '').trim() || (slug ? `plataforma_${slug}` : '');
  if (!database) {
    console.error('Preencha DB_NAME ou DEV_TENANT em backend/.env');
    process.exit(1);
  }
  return {
    database,
    pool: new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
      database,
      max: 2,
    }),
  };
}

const SQL = `
CREATE TABLE IF NOT EXISTS ncm_base (
  codigo CHAR(8) PRIMARY KEY,
  ncm_fmt VARCHAR(10) NOT NULL,
  descricao TEXT NOT NULL DEFAULT '',
  cst_icms VARCHAR(16),
  cst_pis VARCHAR(16),
  cst_cofins VARCHAR(16),
  cfop VARCHAR(16),
  cest VARCHAR(16),
  c_benef VARCHAR(32),
  cst_reforma VARCHAR(16),
  c_class_trib VARCHAR(16),
  ibs VARCHAR(32),
  cbs VARCHAR(32),
  base_legal TEXT,
  anexo VARCHAR(8),
  redutor VARCHAR(32),
  match_tipo VARCHAR(32),
  confianca VARCHAR(16),
  prefixo_usado VARCHAR(8),
  prefixo_len SMALLINT,
  auditoria TEXT,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ncm_base_cclass ON ncm_base (c_class_trib);
CREATE INDEX IF NOT EXISTS idx_ncm_base_cest ON ncm_base (cest);

CREATE TABLE IF NOT EXISTS st_uf_base (
  id BIGSERIAL PRIMARY KEY,
  uf CHAR(2) NOT NULL,
  cest CHAR(7) NOT NULL,
  segmento TEXT,
  mva TEXT,
  operacao_interna CHAR(1) NOT NULL DEFAULT 'S',
  UNIQUE (uf, cest)
);

CREATE INDEX IF NOT EXISTS idx_st_uf_cest ON st_uf_base (uf, cest);

CREATE TABLE IF NOT EXISTS classificacao_lote (
  id SERIAL PRIMARY KEY,
  empresa_id INT REFERENCES empresas(id) ON DELETE SET NULL,
  nome_arquivo TEXT NOT NULL,
  total INT NOT NULL DEFAULT 0,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  arquivo_path TEXT,
  user_id INT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_class_lote_empresa ON classificacao_lote (empresa_id);

CREATE TABLE IF NOT EXISTS classificacao_item (
  id SERIAL PRIMARY KEY,
  lote_id INT NOT NULL REFERENCES classificacao_lote(id) ON DELETE CASCADE,
  indice INT NOT NULL,
  linha_origem INT,
  codigo_item TEXT,
  descricao TEXT NOT NULL DEFAULT '',
  ncm_bruto TEXT NOT NULL DEFAULT '',
  ncm CHAR(8),
  ncm_fmt VARCHAR(10),
  descricao_oficial TEXT NOT NULL DEFAULT '',
  cst_icms VARCHAR(16) NOT NULL DEFAULT '',
  csosn VARCHAR(16) NOT NULL DEFAULT '',
  cst_pis VARCHAR(16) NOT NULL DEFAULT '',
  cst_cofins VARCHAR(16) NOT NULL DEFAULT '',
  cfop VARCHAR(16) NOT NULL DEFAULT '',
  cest VARCHAR(16) NOT NULL DEFAULT '',
  c_benef VARCHAR(32) NOT NULL DEFAULT '',
  cst_reforma VARCHAR(16) NOT NULL DEFAULT '',
  c_class_trib VARCHAR(16) NOT NULL DEFAULT '',
  ibs VARCHAR(32) NOT NULL DEFAULT '',
  cbs VARCHAR(32) NOT NULL DEFAULT '',
  base_legal TEXT NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'pendente',
  alerta TEXT,
  motivo_vazio TEXT,
  manual JSONB NOT NULL DEFAULT '{}'::jsonb,
  nota TEXT,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lote_id, indice)
);

CREATE INDEX IF NOT EXISTS idx_class_item_lote ON classificacao_item (lote_id);
`;

async function main() {
  const { database, pool } = poolDoAlvo();
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log(`  ✅ tenant-085-classificacao_produtos em ${database}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
