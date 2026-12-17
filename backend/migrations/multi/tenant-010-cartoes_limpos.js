/**
 * Migration 010: Cartões limpos (estilo Trello) — cartões com ou sem empresa.
 * Permite criar cartões vazios (sem CNPJ) com comentários e etiquetas.
 * Executar: node migrations/010_cartoes_limpos.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { pool } = require('../../config/database');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../../utils/encryptFields');

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS cartoes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    quadro_id INTEGER NOT NULL REFERENCES quadros(id) ON DELETE CASCADE,
    ordem INTEGER NOT NULL DEFAULT 0,
    titulo TEXT NOT NULL DEFAULT '',
    empresa_id INTEGER REFERENCES empresas(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cartoes_user ON cartoes(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_cartoes_quadro ON cartoes(quadro_id)`,
  `CREATE INDEX IF NOT EXISTS idx_cartoes_empresa ON cartoes(empresa_id)`,
  `CREATE TABLE IF NOT EXISTS cartao_comentarios (
    id SERIAL PRIMARY KEY,
    cartao_id INTEGER NOT NULL REFERENCES cartoes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conteudo TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cartao_comentarios_cartao ON cartao_comentarios(cartao_id)`,
  `CREATE TABLE IF NOT EXISTS cartao_etiquetas (
    cartao_id INTEGER NOT NULL REFERENCES cartoes(id) ON DELETE CASCADE,
    etiqueta_id INTEGER NOT NULL REFERENCES etiquetas(id) ON DELETE CASCADE,
    PRIMARY KEY (cartao_id, etiqueta_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cartao_etiquetas_cartao ON cartao_etiquetas(cartao_id)`,
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const sql of STATEMENTS) {
      await client.query(sql);
    }

    // Migrar user_companies → cartoes (cada uc vira um cartão com empresa_id)
    const ucRows = await client.query(`
      SELECT uc.user_id, uc.empresa_id, uc.quadro_id, uc.ordem, e.razao_social, e.nome_fantasia
      FROM user_companies uc
      INNER JOIN empresas e ON e.id = uc.empresa_id
      WHERE uc.quadro_id IS NOT NULL
    `);

    for (const uc of ucRows.rows) {
      const dec = decryptSensitiveFields('empresas', { razao_social: uc.razao_social, nome_fantasia: uc.nome_fantasia });
      const titulo = (dec.nome_fantasia || dec.razao_social || 'Empresa').trim();
      await client.query(
        `INSERT INTO cartoes (user_id, quadro_id, ordem, titulo, empresa_id)
         SELECT $1, $2, $3, $4, $5
         WHERE NOT EXISTS (SELECT 1 FROM cartoes WHERE user_id = $1 AND empresa_id = $5)`,
        [uc.user_id, uc.quadro_id, uc.ordem, titulo, uc.empresa_id]
      );
    }

    // Migrar empresa_comentarios → cartao_comentarios
    const cartoesByEmpresa = await client.query(`
      SELECT id, empresa_id FROM cartoes WHERE empresa_id IS NOT NULL
    `);
    const mapaEmpresaCartao = {};
    cartoesByEmpresa.rows.forEach((r) => { mapaEmpresaCartao[r.empresa_id] = r.id; });

    const comentRows = await client.query(`SELECT id, empresa_id, user_id, conteudo, created_at FROM empresa_comentarios`);
    for (const c of comentRows.rows) {
      const cartaoId = mapaEmpresaCartao[c.empresa_id];
      if (!cartaoId) continue;
      await client.query(
        `INSERT INTO cartao_comentarios (cartao_id, user_id, conteudo, created_at)
         SELECT $1, $2, $3, $4
         WHERE NOT EXISTS (SELECT 1 FROM cartao_comentarios WHERE cartao_id = $1 AND user_id = $2 AND conteudo = $3 AND created_at = $4)`,
        [cartaoId, c.user_id, c.conteudo, c.created_at]
      );
    }

    // Migrar empresa_etiquetas → cartao_etiquetas
    for (const ee of (await client.query(`SELECT empresa_id, etiqueta_id FROM empresa_etiquetas`)).rows) {
      const cartaoId = mapaEmpresaCartao[ee.empresa_id];
      if (!cartaoId) continue;
      await client.query(
        `INSERT INTO cartao_etiquetas (cartao_id, etiqueta_id) VALUES ($1, $2) ON CONFLICT (cartao_id, etiqueta_id) DO NOTHING`,
        [cartaoId, ee.etiqueta_id]
      );
    }

    await client.query('COMMIT');
    console.log('✅ Migration 010: Cartões limpos criada com sucesso.');
    console.log('   - Tabelas: cartoes, cartao_comentarios, cartao_etiquetas');
    console.log('   - Migrados user_companies → cartoes, empresa_comentarios → cartao_comentarios, empresa_etiquetas → cartao_etiquetas');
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
