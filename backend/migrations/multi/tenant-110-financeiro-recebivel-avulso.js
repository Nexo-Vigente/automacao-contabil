/**
 * tenant-110 — recebível avulso sem cliente cadastrado.
 *
 * Venda de mentoria, software etc. recebida por Pix não tem empresa na carteira:
 * `empresa_id` passa a aceitar nulo e o nome de quem pagou fica em `cliente_nome`.
 * Mensalidade continua sempre ligada a uma empresa (vem do CPS).
 */
const { Pool } = require('pg');

const SQL = `
ALTER TABLE financeiro_recebiveis ALTER COLUMN empresa_id DROP NOT NULL;
ALTER TABLE financeiro_recebiveis ADD COLUMN IF NOT EXISTS cliente_nome TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fin_recebiveis_mensalidade_tem_empresa') THEN
    ALTER TABLE financeiro_recebiveis
      ADD CONSTRAINT fin_recebiveis_mensalidade_tem_empresa
      CHECK (tipo <> 'mensalidade' OR empresa_id IS NOT NULL);
  END IF;
END $$;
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
    .then(() => console.log('tenant-110: recebível avulso pronto'))
    .finally(() => pool.end());
}

module.exports = { aplicar };
