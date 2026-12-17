/**
 * Serviço: Comentários/notas por empresa.
 */
const { pool } = require('../config/database');
const { verificarAcessoEmpresa } = require('../utils/carteiraEscritorio');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../utils/encryptFields');

async function listar(empresaId, userId) {
  await verificarAcesso(empresaId, userId);
  const result = await pool.query(
    `SELECT c.id, c.empresa_id, c.user_id, c.conteudo, c.created_at, u.name as user_name
     FROM empresa_comentarios c
     INNER JOIN users u ON u.id = c.user_id
     WHERE c.empresa_id = $1
     ORDER BY c.created_at DESC`,
    [empresaId]
  );
  return result.rows.map((r) => {
    const userDec = decryptSensitiveFields('users', { name: r.user_name });
    const comentDec = decryptSensitiveFields('empresa_comentarios', { conteudo: r.conteudo });
    return {
      id: r.id,
      empresa_id: r.empresa_id,
      user_id: r.user_id,
      user_name: userDec.name || r.user_name || 'Usuário',
      conteudo: comentDec.conteudo ?? r.conteudo ?? '',
      created_at: r.created_at,
      can_edit: r.user_id === userId,
    };
  });
}

async function criar(empresaId, userId, conteudo) {
  await verificarAcesso(empresaId, userId);
  const texto = String(conteudo || '').trim();
  if (!texto) {
    const err = new Error('Conteúdo do comentário é obrigatório.');
    err.status = 400;
    throw err;
  }
  const enc = encryptSensitiveFields('empresa_comentarios', { conteudo: texto });
  const result = await pool.query(
    `INSERT INTO empresa_comentarios (empresa_id, user_id, conteudo) VALUES ($1, $2, $3) RETURNING id, empresa_id, user_id, conteudo, created_at`,
    [empresaId, userId, enc.conteudo ?? texto]
  );
  const row = result.rows[0];
  const userResult = await pool.query(`SELECT name FROM users WHERE id = $1`, [userId]);
  const userDec = decryptSensitiveFields('users', { name: userResult.rows[0]?.name });
  const comentDec = decryptSensitiveFields('empresa_comentarios', { conteudo: row.conteudo });
  return {
    ...row,
    conteudo: comentDec.conteudo ?? row.conteudo ?? '',
    user_name: userDec.name || 'Usuário',
  };
}

async function atuar(empresaId, comentarioId, userId, conteudo) {
  await verificarAcesso(empresaId, userId);
  const texto = String(conteudo || '').trim();
  if (!texto) {
    const err = new Error('Conteúdo do comentário é obrigatório.');
    err.status = 400;
    throw err;
  }
  const check = await pool.query(
    `SELECT id FROM empresa_comentarios WHERE id = $1 AND empresa_id = $2 AND user_id = $3`,
    [comentarioId, empresaId, userId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Comentário não encontrado ou sem permissão para editar.');
    err.status = 404;
    throw err;
  }
  const enc = encryptSensitiveFields('empresa_comentarios', { conteudo: texto });
  const result = await pool.query(
    `UPDATE empresa_comentarios SET conteudo = $1 WHERE id = $2 RETURNING id, empresa_id, user_id, conteudo, created_at`,
    [enc.conteudo ?? texto, comentarioId]
  );
  const row = result.rows[0];
  const userResult = await pool.query(`SELECT name FROM users WHERE id = $1`, [userId]);
  const userDec = decryptSensitiveFields('users', { name: userResult.rows[0]?.name });
  const comentDec = decryptSensitiveFields('empresa_comentarios', { conteudo: row.conteudo });
  return {
    ...row,
    conteudo: comentDec.conteudo ?? row.conteudo ?? '',
    user_name: userDec.name || 'Usuário',
  };
}

async function excluir(empresaId, comentarioId, userId) {
  await verificarAcesso(empresaId, userId);
  const check = await pool.query(
    `SELECT id FROM empresa_comentarios WHERE id = $1 AND empresa_id = $2 AND user_id = $3`,
    [comentarioId, empresaId, userId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Comentário não encontrado ou sem permissão para excluir.');
    err.status = 404;
    throw err;
  }
  await pool.query(`DELETE FROM empresa_comentarios WHERE id = $1`, [comentarioId]);
}

async function verificarAcesso(empresaId, userId) {
  await verificarAcessoEmpresa(empresaId, userId);
}

module.exports = {
  listar,
  criar,
  atuar,
  excluir,
};
