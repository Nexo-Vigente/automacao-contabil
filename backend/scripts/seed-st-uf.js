/**
 * Seed st_uf_base a partir de st_<uf>_cests.json (espelho de seed-st-sp.js).
 *
 *   DB_NAME=plataforma_xxx node scripts/seed-st-uf.js --uf PR
 *   node scripts/seed-st-uf.js --uf BA
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

function parseArgs(argv) {
  const out = { uf: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uf' && argv[i + 1]) {
      out.uf = String(argv[++i]).toUpperCase();
    }
  }
  return out;
}

async function main() {
  const { uf } = parseArgs(process.argv.slice(2));
  if (!uf || !/^[A-Z]{2}$/.test(uf)) {
    console.error('Uso: node scripts/seed-st-uf.js --uf PR');
    process.exit(1);
  }

  const jsonPath = path.join(
    __dirname,
    '..',
    'data',
    'classificacao',
    `st_${uf.toLowerCase()}_cests.json`,
  );
  if (!fs.existsSync(jsonPath)) {
    console.error(`JSON não encontrado: ${jsonPath}`);
    console.error('O JSON de referência dessa UF não está na pasta de classificação.');
    process.exit(1);
  }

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

  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const rows = data.rows || [];
  console.log(`seed st_uf_base ${uf} → ${database} (${rows.length} CEST)`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM st_uf_base WHERE uf = $1`, [uf]);
    for (const r of rows) {
      await client.query(
        `INSERT INTO st_uf_base (uf, cest, segmento, mva, operacao_interna)
         VALUES ($1, $2, $3, $4, 'S')
         ON CONFLICT (uf, cest) DO UPDATE SET
           segmento = EXCLUDED.segmento,
           mva = EXCLUDED.mva,
           operacao_interna = EXCLUDED.operacao_interna`,
        [
          uf,
          r.cest,
          r.segmento || null,
          r.mva != null ? String(r.mva) : null,
        ],
      );
    }
    await client.query('COMMIT');
    console.log(`  ✅ ${rows.length} CEST ST ${uf}`);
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
