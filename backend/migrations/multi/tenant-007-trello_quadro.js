/**
 * Migration 007: Quadro estilo Trello - quadros, etiquetas, posição das empresas.
 * Executar: node migrations/007_trello_quadro.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../../utils/encryptFields');

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS quadros (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    ordem INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quadros_user_id ON quadros(user_id)`,
  `CREATE TABLE IF NOT EXISTS etiquetas (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    cor TEXT NOT NULL DEFAULT 'cinza',
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_etiquetas_user_id ON etiquetas(user_id)`,
  `CREATE TABLE IF NOT EXISTS empresa_etiquetas (
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    etiqueta_id INTEGER NOT NULL REFERENCES etiquetas(id) ON DELETE CASCADE,
    PRIMARY KEY (empresa_id, etiqueta_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_empresa_etiquetas_empresa ON empresa_etiquetas(empresa_id)`,
  `ALTER TABLE user_companies ADD COLUMN IF NOT EXISTS quadro_id INTEGER REFERENCES quadros(id) ON DELETE SET NULL`,
  `ALTER TABLE user_companies ADD COLUMN IF NOT EXISTS ordem INTEGER NOT NULL DEFAULT 0`,
  `CREATE INDEX IF NOT EXISTS idx_user_companies_quadro ON user_companies(quadro_id)`,
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const sql of STATEMENTS) {
      await client.query(sql);
    }

    const encTarefas = encryptSensitiveFields('quadros', { nome: 'TAREFAS' });
    const encCarteira = encryptSensitiveFields('quadros', { nome: 'EMPRESAS DA CARTEIRA' });
    const nomeTarefas = encTarefas.nome ?? 'TAREFAS';
    const nomeCarteira = encCarteira.nome ?? 'EMPRESAS DA CARTEIRA';

    const usersComEmpresas = await client.query(`
      SELECT DISTINCT uc.user_id FROM user_companies uc
    `);
    for (const r of usersComEmpresas.rows) {
      const userId = r.user_id;
      const qs = await client.query(`SELECT id, nome FROM quadros WHERE user_id = $1`, [userId]);
      const jaTemCarteira = qs.rows.some((q) => {
        const dec = decryptSensitiveFields('quadros', { nome: q.nome });
        return (dec.nome || q.nome) === 'EMPRESAS DA CARTEIRA';
      });
      if (jaTemCarteira) continue;
      await client.query(
        `INSERT INTO quadros (user_id, nome, ordem) VALUES ($1, $2, 0)`,
        [userId, nomeTarefas]
      );
      const quadResult = await client.query(
        `INSERT INTO quadros (user_id, nome, ordem) VALUES ($1, $2, 1) RETURNING id`,
        [userId, nomeCarteira]
      );
      await client.query(`UPDATE user_companies SET quadro_id = $1 WHERE user_id = $2`, [
        quadResult.rows[0].id,
        userId,
      ]);
    }

    const usersSemQuadros = await client.query(`
      SELECT id FROM users
      WHERE NOT EXISTS (SELECT 1 FROM quadros WHERE quadros.user_id = users.id)
    `);
    for (const row of usersSemQuadros.rows) {
      await client.query(
        `INSERT INTO quadros (user_id, nome, ordem) VALUES ($1, $2, 0), ($1, $3, 1)`,
        [row.id, nomeTarefas, nomeCarteira]
      );
    }

    await client.query('COMMIT');
    console.log('✅ Migration 007: Quadro Trello criado com sucesso.');
    console.log('   - Tabelas: quadros, etiquetas, empresa_etiquetas');
    console.log('   - user_companies: quadro_id, ordem');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    client.release();
    pool.end();
  }
}

run();
