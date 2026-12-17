/**
 * Seed ncm_base a partir do dump portado.
 *
 *   DB_NAME=plataforma_xxx node scripts/seed-ncm-base.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const SEED = path.join(__dirname, '..', 'data', 'classificacao', 'ncm_base_seed.json');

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

  const data = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  const rows = data.rows || [];
  console.log(`seed ncm_base → ${database} (${rows.length} linhas)`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE ncm_base');
    const sql = `
      INSERT INTO ncm_base (
        codigo, ncm_fmt, descricao, cst_icms, cst_pis, cst_cofins, cfop, cest, c_benef,
        cst_reforma, c_class_trib, ibs, cbs, base_legal, anexo, redutor,
        match_tipo, confianca, prefixo_usado, prefixo_len, auditoria, atualizado_em
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
        COALESCE($22::timestamptz, NOW())
      )`;
    for (const r of rows) {
      await client.query(sql, [
        r.codigo, r.ncm_fmt, r.descricao || '',
        r.cst_icms, r.cst_pis, r.cst_cofins, r.cfop, r.cest, r.c_benef,
        r.cst_reforma, r.c_class_trib, r.ibs, r.cbs, r.base_legal, r.anexo, r.redutor,
        r.match_tipo, r.confianca, r.prefixo_usado, r.prefixo_len, r.auditoria,
        r.atualizado_em || null,
      ]);
    }
    await client.query('COMMIT');
    console.log(`  ✅ ${rows.length} NCM em ncm_base`);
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
