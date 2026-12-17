/**
 * Notícias do ramo contábil/tributário (jornal interno): coletadas dos sites oficiais
 * (Receita Federal, Fazenda/Reforma, etc.), guardadas no banco para histórico.
 * Executar: node migrations/051_noticias.js
 */
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || (console.error('Preencha DB_NAME em backend/.env'), process.exit(1)),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
});

async function up() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS noticias (
        id            SERIAL PRIMARY KEY,
        fonte         TEXT NOT NULL,
        tema          TEXT NOT NULL DEFAULT 'geral',
        titulo        TEXT NOT NULL,
        resumo        TEXT,
        link          TEXT NOT NULL UNIQUE,
        imagem        TEXT,
        resumo_ia     TEXT,
        data_publicacao TIMESTAMPTZ,
        coletada_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_noticias_data ON noticias (data_publicacao DESC NULLS LAST);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_noticias_tema ON noticias (tema);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_noticias_fonte ON noticias (fonte);`);
    console.log('Migration 051: tabela noticias OK.');
  } finally {
    client.release();
    await pool.end();
  }
}

up().catch((e) => { console.error(e); process.exit(1); });
