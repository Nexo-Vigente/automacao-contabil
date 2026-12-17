/**
 * Seed st_uf_base SP a partir da planilha CONFAZ (Op. Interna = S).
 *
 *   DB_NAME=plataforma_xxx node scripts/seed-st-sp.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const JSON_PATH = path.join(__dirname, '..', 'data', 'classificacao', 'st_sp_cests.json');

async function main() {
  const slugEnv = String(process.env.DEV_TENANT || '').trim().toLowerCase();
  const database = String(process.env.DB_NAME || '').trim()
    || (slugEnv ? `plataforma_${slugEnv}` : '');
  if (!database) {
    console.error('Preencha DB_NAME ou DEV_TENANT.');
    process.exit(1);
  }
  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
    database,
  });

  const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  const rows = data.rows || [];
  console.log(`seed st_uf_base SP → ${database} (${rows.length} CEST)`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM st_uf_base WHERE uf = 'SP'`);
    for (const r of rows) {
      await client.query(
        `INSERT INTO st_uf_base (uf, cest, segmento, mva, operacao_interna)
         VALUES ('SP', $1, $2, $3, 'S')
         ON CONFLICT (uf, cest) DO UPDATE SET segmento = EXCLUDED.segmento, mva = EXCLUDED.mva`,
        [r.cest, r.segmento || null, r.mva != null ? String(r.mva) : null],
      );
    }
    await client.query('COMMIT');
    console.log(`  ✅ ${rows.length} CEST ST SP`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
