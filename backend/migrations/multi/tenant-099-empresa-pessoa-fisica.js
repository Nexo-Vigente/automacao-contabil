/** Permite contratante pessoa física identificado por CPF e CEI/CAEPF. */
const { Pool } = require('pg');

const SQL = `
ALTER TABLE empresas
  ALTER COLUMN cnpj DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS tipo_pessoa VARCHAR(10) NOT NULL DEFAULT 'PJ',
  ADD COLUMN IF NOT EXISTS cpf TEXT,
  ADD COLUMN IF NOT EXISTS cei_caepf TEXT;

ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_tipo_pessoa_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_tipo_pessoa_check
  CHECK (tipo_pessoa IN ('PJ', 'PF_CEI'));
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
  aplicar(pool).then(() => console.log('empresa pessoa física/CEI pronta.')).finally(() => pool.end());
}

module.exports = { aplicar };
