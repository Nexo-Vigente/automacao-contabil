/**
 * tenant-107 — cliente pessoa física comum + dados persistentes do Simulador CNPJ Técnico.
 * O CPF continua cifrado em `empresas`; o formulário inteiro é cifrado em `dados_json`.
 */
const { Pool } = require('pg');

const SQL = `
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_tipo_pessoa_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_tipo_pessoa_check
  CHECK (tipo_pessoa IN ('PJ', 'PF', 'PF_CEI'));

CREATE TABLE IF NOT EXISTS empresa_reforma_cnpj_tech_config (
  empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
  dados_json TEXT NOT NULL,
  atualizado_por INTEGER,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE empresa_reforma_cnpj_tech_config IS
  'Questionário cifrado do Simulador CNPJ Técnico para clientes pessoa física.';
`;

async function aplicar(pool) { await pool.query(SQL); }

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '../../../.env.local') });
  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
  });
  aplicar(pool)
    .then(() => console.log('tenant-107: Simulador CNPJ Técnico pronto'))
    .finally(() => pool.end());
}

module.exports = { aplicar };
