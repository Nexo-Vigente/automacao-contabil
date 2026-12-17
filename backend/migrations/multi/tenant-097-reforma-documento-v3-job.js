'use strict';

const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS reforma_documento_v3_job (
  id UUID PRIMARY KEY,
  empresa_id BIGINT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  competencia_chave TEXT NOT NULL,
  versao TEXT NOT NULL,
  geracao INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('fila', 'processando', 'pronto', 'erro')),
  solicitado_por BIGINT,
  payload TEXT,
  erro TEXT,
  solicitado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  iniciado_em TIMESTAMPTZ,
  concluido_em TIMESTAMPTZ,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (empresa_id, competencia_chave, versao)
);

CREATE INDEX IF NOT EXISTS idx_reforma_documento_v3_job_status
  ON reforma_documento_v3_job (status, solicitado_em);
`;

async function run() {
  await pool.query(SQL);
  console.log('tenant-097: fila/cache persistente do Documento V3 OK');
}

if (require.main === module) {
  run().then(() => process.exit(0)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { SQL, run };
