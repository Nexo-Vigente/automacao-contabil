/**
 * Migration 008: Comentários/notas por empresa (estilo Trello).
 * Executar: node migrations/008_empresa_comentarios.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS empresa_comentarios (
    id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conteudo TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_empresa_comentarios_empresa ON empresa_comentarios(empresa_id)`,
  `CREATE INDEX IF NOT EXISTS idx_empresa_comentarios_user ON empresa_comentarios(user_id)`,
];

async function run() {
  const client = await pool.connect();
  try {
    for (const sql of STATEMENTS) {
      await client.query(sql);
    }
    console.log('Migration 008: empresa_comentarios criada.');
  } catch (err) {
    console.error('Erro migration 008:', err);
    throw err;
  } finally {
    client.release();
    pool.end();
  }
}

run();
