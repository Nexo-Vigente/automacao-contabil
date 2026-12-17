/**
 * Integração com o cofre de XMLs da SIEG.
 *
 * `sieg_config` — 1 linha por TENANT (a API Key é do escritório, não da empresa).
 *   Nem todo escritório usa SIEG: sem linha (ou sem api_key), a integração fica
 *   desligada e o chip aparece desabilitado. Client ID + Secret são da PLATAFORMA
 *   e moram no .env (SIEG_CLIENT_ID / SIEG_SECRET_KEY) — nunca aqui.
 *
 * `sieg_sync` — controle por empresa + tipo + janela, para não repedir o que já
 *   veio. O limite é apertado (2 req/min no /baixar-xmls), então cada requisição
 *   economizada conta. A idempotência REAL vem da chave de acesso: importarXml já
 *   rejeita nota duplicada. Isto aqui é só economia de requisição.
 *
 * Janela: o /baixar-xmls aceita no máximo 2 MESES entre as datas de emissão
 * Por isso `data_inicio`/`data_fim`
 * em vez de competência: uma varredura longa é fatiada em janelas de 2 meses.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-080-sieg_integracao.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');

/**
 * ⚠️ `DB_NAME` NÃO é lido por `config/conexao.js` — fora de request o pool cai
 * no `DEV_TENANT` do .env. Seguir a instrução acima com o pool compartilhado
 * rodaria a migration NO TENANT ERRADO, em silêncio (as demais migrations em
 * `multi/` têm essa armadilha). Aqui abrimos a conexão explicitamente no banco
 * pedido e imprimimos qual foi, para não haver dúvida.
 */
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
CREATE TABLE IF NOT EXISTS sieg_config (
  id SERIAL PRIMARY KEY,
  api_key TEXT,
  api_key_ultimos4 VARCHAR(8),
  nivel_acesso VARCHAR(16),
  expira_em DATE,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  ultima_validacao TIMESTAMPTZ,
  ultimo_erro TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sieg_config_linha_unica CHECK (id = 1)
);

CREATE TABLE IF NOT EXISTS sieg_sync (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  xml_type SMALLINT NOT NULL,
  sentido VARCHAR(8) NOT NULL DEFAULT 'saida',
  data_inicio DATE NOT NULL,
  data_fim DATE NOT NULL,
  ultimo_skip INTEGER NOT NULL DEFAULT 0,
  total_baixado INTEGER NOT NULL DEFAULT 0,
  completo BOOLEAN NOT NULL DEFAULT FALSE,
  ultima_sync TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sieg_sync_janela
  ON sieg_sync (empresa_id, xml_type, sentido, data_inicio, data_fim);

CREATE INDEX IF NOT EXISTS idx_sieg_sync_empresa
  ON sieg_sync (empresa_id, ultima_sync DESC);

COMMENT ON TABLE sieg_config IS
  'API Key do cofre SIEG do escritório (1 linha por escritório, cifrada). Client ID e Secret da plataforma ficam no .env.';
COMMENT ON COLUMN sieg_config.api_key IS
  'Cifrada por encryptSensitiveFields. NUNCA devolver ao front — usar api_key_ultimos4 para exibição.';
COMMENT ON COLUMN sieg_config.expira_em IS
  'A chave da SIEG expira (mín. 3 meses, máx. 5 anos, escolhido na criação). Sem aviso prévio a integração morre.';
COMMENT ON TABLE sieg_sync IS
  'Controle de janelas já varridas, para não repetir a busca (limite de 2 req/min). A idempotência real vem da chave de acesso na importação do XML.';
COMMENT ON COLUMN sieg_sync.data_fim IS
  'Janela de no máximo 2 meses — limite do /baixar-xmls (ver docs/modulos/sieg.md §2.1).';
`;

async function run() {
  const { database, pool } = poolDoAlvo();
  try {
    await pool.query(SQL);
    console.log(`  ✅ tenant-080-sieg_integracao em ${database}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { run };
