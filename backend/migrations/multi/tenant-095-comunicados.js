'use strict';

/**
 * Central de Comunicados — modelos reutilizáveis, documentos aplicados,
 * versões imutáveis e PDFs gerados. Cada tenant recebe suas próprias tabelas.
 */
const { pool } = require('../../config/database');

async function run(db = pool) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS comunicado_modelos (
      id BIGSERIAL PRIMARY KEY,
      nome VARCHAR(160) NOT NULL,
      descricao VARCHAR(500),
      conteudo JSONB NOT NULL,
      criado_por INTEGER NOT NULL,
      atualizado_por INTEGER NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      arquivado_em TIMESTAMPTZ
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_comunicado_modelos_nome_ativo
      ON comunicado_modelos (LOWER(nome)) WHERE arquivado_em IS NULL;

    CREATE TABLE IF NOT EXISTS comunicados (
      id BIGSERIAL PRIMARY KEY,
      modelo_id BIGINT REFERENCES comunicado_modelos(id) ON DELETE SET NULL,
      empresa_id BIGINT REFERENCES empresas(id) ON DELETE SET NULL,
      competencia VARCHAR(7),
      nome VARCHAR(160) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'rascunho'
        CHECK (status IN ('rascunho', 'gerado')),
      conteudo JSONB NOT NULL,
      indicadores JSONB NOT NULL DEFAULT '[]'::jsonb,
      versao_atual INTEGER NOT NULL DEFAULT 1,
      criado_por INTEGER NOT NULL,
      atualizado_por INTEGER NOT NULL,
      aprovado_por INTEGER,
      aprovado_em TIMESTAMPTZ,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_comunicados_status_atualizado
      ON comunicados (status, atualizado_em DESC);
    CREATE INDEX IF NOT EXISTS idx_comunicados_empresa
      ON comunicados (empresa_id, atualizado_em DESC);

    CREATE TABLE IF NOT EXISTS comunicado_versoes (
      id BIGSERIAL PRIMARY KEY,
      comunicado_id BIGINT NOT NULL REFERENCES comunicados(id) ON DELETE CASCADE,
      versao INTEGER NOT NULL,
      conteudo JSONB NOT NULL,
      indicadores JSONB NOT NULL DEFAULT '[]'::jsonb,
      origem VARCHAR(20) NOT NULL DEFAULT 'manual'
        CHECK (origem IN ('manual', 'ia', 'restauracao', 'criacao')),
      instrucao_resumo VARCHAR(500),
      modelo_ia VARCHAR(120),
      uso_ia JSONB,
      criado_por INTEGER NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (comunicado_id, versao)
    );

    CREATE TABLE IF NOT EXISTS comunicado_geracoes (
      id BIGSERIAL PRIMARY KEY,
      comunicado_id BIGINT NOT NULL REFERENCES comunicados(id) ON DELETE CASCADE,
      versao INTEGER NOT NULL,
      nome_arquivo VARCHAR(220) NOT NULL,
      sha256 CHAR(64) NOT NULL,
      tamanho_bytes INTEGER NOT NULL,
      pdf BYTEA NOT NULL,
      gerado_por INTEGER NOT NULL,
      gerado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_comunicado_geracoes_documento
      ON comunicado_geracoes (comunicado_id, gerado_em DESC);
  `);
}

if (require.main === module) {
  run().then(() => {
    console.log('tenant-095: Central de Comunicados OK');
    process.exit(0);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { run };
