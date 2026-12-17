/**
 * Migration 060: consultor_mensagens.passos JSONB → TEXT (suporta string cifrada O14).
 * Idempotente — só altera se a coluna ainda for jsonb.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const SQL = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'consultor_mensagens'
      AND column_name = 'passos'
      AND udt_name = 'jsonb'
  ) THEN
    ALTER TABLE consultor_mensagens ALTER COLUMN passos DROP DEFAULT;
    ALTER TABLE consultor_mensagens
      ALTER COLUMN passos TYPE TEXT USING passos::text;
    RAISE NOTICE 'consultor_mensagens.passos: JSONB → TEXT';
  ELSE
    RAISE NOTICE 'consultor_mensagens.passos: já TEXT ou tabela ausente — skip';
  END IF;
END $$;
`;

async function run() {
  const client = await pool.connect();
  try {
    await client.query(SQL);
    console.log('Migration 060: consultor passos TEXT (cifrado) OK');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

module.exports = { SQL, run };
