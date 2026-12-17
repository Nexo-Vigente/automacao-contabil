/**
 * Migration 039: Pipeline e-Social — eventos, consulta nacional, campos pró-labore.
 * Uso: node migrations/039_esocial_pipeline.js
 */
const { pool } = require('../../config/database');

const SQL = `
ALTER TABLE empresa_socios
  ADD COLUMN IF NOT EXISTS cod_lotacao VARCHAR(30),
  ADD COLUMN IF NOT EXISTS ide_tab_rubr VARCHAR(20) DEFAULT '1';

ALTER TABLE empresa_prolabore_mensal
  ADD COLUMN IF NOT EXISTS data_pagamento DATE,
  ADD COLUMN IF NOT EXISTS ide_dm_dev VARCHAR(30) DEFAULT '1';

CREATE TABLE IF NOT EXISTS esocial_empregador_config (
  empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
  class_trib VARCHAR(4) DEFAULT '01',
  nat_jur VARCHAR(4) DEFAULT '2062',
  ind_coop SMALLINT DEFAULT 0,
  ind_constr SMALLINT DEFAULT 0,
  ind_des_folha SMALLINT DEFAULT 0,
  ind_opt_reg_eletron SMALLINT DEFAULT 1,
  ind_ent_ed VARCHAR(1) DEFAULT 'N',
  ind_ett VARCHAR(1) DEFAULT 'N',
  dados_json JSONB DEFAULT '{}'::jsonb,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS esocial_eventos (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  socio_id INTEGER REFERENCES empresa_socios(id) ON DELETE SET NULL,
  competencia CHAR(7),
  passo_id VARCHAR(40) NOT NULL,
  tipo_evento VARCHAR(20),
  fase VARCHAR(20) NOT NULL DEFAULT 'cadastro',
  ambiente VARCHAR(20) NOT NULL DEFAULT 'restrita',
  xml TEXT,
  xml_assinado TEXT,
  protocolo_envio TEXT,
  cd_resposta_lote INTEGER,
  desc_resposta_lote TEXT,
  cd_resposta_evento INTEGER,
  nr_recibo VARCHAR(80),
  status VARCHAR(32) NOT NULL DEFAULT 'pendente',
  erros JSONB DEFAULT '[]'::jsonb,
  ocorrencias JSONB DEFAULT '[]'::jsonb,
  enviado_em TIMESTAMPTZ,
  consultado_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_esocial_eventos_empresa ON esocial_eventos (empresa_id);
CREATE INDEX IF NOT EXISTS idx_esocial_eventos_socio_comp ON esocial_eventos (socio_id, competencia);
CREATE UNIQUE INDEX IF NOT EXISTS idx_esocial_eventos_passo
  ON esocial_eventos (empresa_id, socio_id, competencia, passo_id)
  WHERE socio_id IS NOT NULL AND competencia IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_esocial_eventos_passo_cadastro
  ON esocial_eventos (empresa_id, passo_id)
  WHERE socio_id IS NULL AND competencia IS NULL AND passo_id IN ('s1000','s1005','s1010','s1020');

CREATE TABLE IF NOT EXISTS esocial_consulta_nacional (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  socio_id INTEGER REFERENCES empresa_socios(id) ON DELETE SET NULL,
  tipo_consulta VARCHAR(60) NOT NULL,
  ambiente VARCHAR(20) NOT NULL DEFAULT 'producao',
  resultado JSONB DEFAULT '{}'::jsonb,
  eventos_encontrados JSONB DEFAULT '[]'::jsonb,
  cenario VARCHAR(20),
  consultado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_esocial_consulta_empresa ON esocial_consulta_nacional (empresa_id, consultado_em DESC);

COMMENT ON TABLE esocial_eventos IS 'Eventos e-Social por passo do pipeline — recibos e erros da Receita';
COMMENT ON TABLE esocial_consulta_nacional IS 'Cache consulta histórico nacional (MOD §7.7) — zero envio';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Migration 039: pipeline e-Social aplicada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
