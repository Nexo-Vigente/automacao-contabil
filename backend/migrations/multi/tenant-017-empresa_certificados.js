/**
 * Migration 017: certificado digital A1 por empresa (pfx + senha criptografados).
 * Executar: node migrations/017_empresa_certificados.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
CREATE TABLE IF NOT EXISTS empresa_certificados (
  id SERIAL PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  tipo VARCHAR(32) NOT NULL DEFAULT 'a1_ecnpj',
  pfx_criptografado TEXT NOT NULL,
  senha_criptografada TEXT NOT NULL,
  cnpj_certificado VARCHAR(14),
  titular TEXT,
  valido_de TIMESTAMPTZ,
  valido_ate TIMESTAMPTZ,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_empresa_certificados_empresa_ativo
  ON empresa_certificados (empresa_id, ativo);

COMMENT ON TABLE empresa_certificados IS 'Certificado digital A1 por empresa (NFS-e e demais integrações que exijam mTLS do prestador)';
`;

async function run() {
  try {
    await pool.query(SQL);
    console.log('Tabela empresa_certificados criada/verificada.');
  } catch (err) {
    console.error('Erro:', err.message);
    process.exit(1);
  } finally {
    pool.end();
  }
}

run();
