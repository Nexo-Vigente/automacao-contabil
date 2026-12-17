'use strict';

function validarSchema(schema) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(String(schema || ''))) throw new Error('IMPORTADOR_V2_SCHEMA_INVALIDO');
  return schema;
}

function sqlCriacao(schema = 'public') {
  const s = validarSchema(schema);
  return `
    CREATE TABLE IF NOT EXISTS ${s}.fat_import_v2_staging (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      empresa_id TEXT NOT NULL,
      chave_execucao TEXT NOT NULL,
      manifesto_projecoes_id TEXT NOT NULL,
      payload_hash CHAR(64) NOT NULL,
      estado TEXT NOT NULL CHECK (estado IN ('bloqueado', 'pronto', 'promovido', 'revertido')),
      bloqueios JSONB NOT NULL DEFAULT '[]'::jsonb,
      totais JSONB NOT NULL,
      payload JSONB NOT NULL,
      promocao JSONB,
      reversao JSONB,
      criado_em TIMESTAMPTZ NOT NULL,
      atualizado_em TIMESTAMPTZ NOT NULL,
      UNIQUE (tenant_id, empresa_id, chave_execucao)
    );

    CREATE TABLE IF NOT EXISTS ${s}.fat_import_v2_resultado_sombra (
      staging_id TEXT PRIMARY KEY REFERENCES ${s}.fat_import_v2_staging(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL,
      empresa_id TEXT NOT NULL,
      payload_hash CHAR(64) NOT NULL,
      payload JSONB NOT NULL,
      promovido_em TIMESTAMPTZ NOT NULL
    );

    COMMENT ON TABLE ${s}.fat_import_v2_staging IS
      'Staging isolado do Importador Fiscal V2; não altera o faturamento legado.';
    COMMENT ON TABLE ${s}.fat_import_v2_resultado_sombra IS
      'Resultado promovido do V2 em sombra, antes do corte para o faturamento oficial.';
  `;
}

async function aplicar(pool, { schema = 'public' } = {}) {
  await pool.query(sqlCriacao(schema));
}

module.exports = { aplicar, sqlCriacao, validarSchema };
