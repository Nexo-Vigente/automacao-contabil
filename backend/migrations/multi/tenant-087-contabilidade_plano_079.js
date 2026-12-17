/**
 * Plano referencial 079 — estoque, imobilizado, DAS, receita de mercadorias, folha.
 * UPSERT do JSON sem apagar planos da empresa.
 *
 *   DB_NAME=plataforma_escritorio node migrations/multi/tenant-087-contabilidade_plano_079.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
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

async function main() {
  const { database, pool } = poolDoAlvo();
  const jsonPath = path.join(__dirname, '..', '..', 'data', 'contabilidade', 'plano_referencial_sped.json');
  const contas = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let upserted = 0;
    for (const c of contas) {
      await client.query(
        `INSERT INTO plano_contas_referencial
          (codigo, descricao, tipo, nivel, analitica, pai_codigo, versao_sped, plano_sped)
         VALUES ($1, $2, $3, $4, $5, $6, '2025', 'P150')
         ON CONFLICT (codigo) DO UPDATE SET
           descricao = EXCLUDED.descricao,
           tipo = EXCLUDED.tipo,
           nivel = EXCLUDED.nivel,
           analitica = EXCLUDED.analitica,
           pai_codigo = EXCLUDED.pai_codigo`,
        [c.codigo, c.descricao, c.tipo, c.nivel, !!c.analitica, c.pai || null]
      );
      upserted += 1;
    }
    await client.query('COMMIT');
    console.log(`  ✅ tenant-087-contabilidade_plano_079 em ${database} (${upserted} contas)`);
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
