/**
 * Reconstrução gerencial por OFX.
 *
 * Mantém o movimento bruto imutável e registra, separadamente, como a
 * contrapartida foi proposta/confirmada. As colunas não transformam um OFX em
 * documento contábil: elas permitem filtrar relatórios documentais, gerenciais
 * e consolidados sem perder a origem nem a incerteza.
 *
 *   DB_NAME=plataforma_<slug> node migrations/multi/tenant-090-reconstrucao_gerencial_ofx.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');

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
ALTER TABLE extrato_movimento
  ADD COLUMN IF NOT EXISTS classificacao_origem VARCHAR(30) NOT NULL DEFAULT 'nao_classificado',
  ADD COLUMN IF NOT EXISTS classificacao_faixa VARCHAR(30) NOT NULL DEFAULT 'sem_classificacao',
  ADD COLUMN IF NOT EXISTS classificacao_categoria VARCHAR(80),
  ADD COLUMN IF NOT EXISTS documentacao_status VARCHAR(20) NOT NULL DEFAULT 'sem_documento',
  ADD COLUMN IF NOT EXISTS incluir_valuation BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS confirmado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirmado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_extrato_faixa_revisao
  ON extrato_movimento (empresa_id, classificacao_faixa, data DESC);

COMMENT ON COLUMN extrato_movimento.classificacao_origem IS
  'nao_classificado, regra_interna, ia_legada, confirmacao_humana ou manual_lote';
COMMENT ON COLUMN extrato_movimento.classificacao_faixa IS
  'sem_classificacao, pre_classificado, duvida, confirmado ou no_razao';
COMMENT ON COLUMN extrato_movimento.documentacao_status IS
  'sem_documento, conciliado_nota ou informado';
`;

async function main() {
  const { database, pool } = poolDoAlvo();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL);
    await client.query(`
      UPDATE extrato_movimento
      SET classificacao_faixa = CASE
            WHEN lancamento_id IS NOT NULL OR status IN ('lancado', 'conciliado') THEN 'no_razao'
            WHEN status = 'classificado' THEN 'confirmado'
            WHEN status = 'sugerido' AND COALESCE(confianca, 0) >= 80 THEN 'pre_classificado'
            WHEN status = 'sugerido' THEN 'duvida'
            ELSE 'sem_classificacao'
          END,
          classificacao_origem = CASE
            WHEN ia_modelo IS NOT NULL THEN 'ia_legada'
            WHEN status IN ('sugerido', 'classificado', 'lancado', 'conciliado') THEN 'regra_interna'
            ELSE 'nao_classificado'
          END,
          documentacao_status = CASE
            WHEN status = 'conciliado' THEN 'conciliado_nota'
            ELSE documentacao_status
          END
    `);
    await client.query('COMMIT');
    console.log(`  ✅ tenant-090-reconstrucao_gerencial_ofx em ${database}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
