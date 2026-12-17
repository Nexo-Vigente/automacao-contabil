/**
 * Serviço: Comentários por cartão (funciona com cartões empresa e cartões vazios).
 */
const { pool } = require('../config/database');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../utils/encryptFields');

async function listar(cartaoId, userId) {
  await verificarAcesso(cartaoId, userId);
  const result = await pool.query(
    `SELECT c.id, c.cartao_id, c.user_id, c.conteudo, c.created_at, u.name as user_name
     FROM cartao_comentarios c
     INNER JOIN users u ON u.id = c.user_id
     WHERE c.cartao_id = $1
     ORDER BY c.created_at DESC`,
    [cartaoId]
  );
  return result.rows.map((r) => {
    const userDec = decryptSensitiveFields('users', { name: r.user_name });
    const comentDec = decryptSensitiveFields('cartao_comentarios', { conteudo: r.conteudo });
    return {
      id: r.id,
      cartao_id: r.cartao_id,
      user_id: r.user_id,
      user_name: userDec.name || r.user_name || 'Usuário',
      conteudo: comentDec.conteudo ?? r.conteudo ?? '',
      created_at: r.created_at,
      can_edit: r.user_id === userId,
    };
  });
}

async function criar(cartaoId, userId, conteudo) {
  await verificarAcesso(cartaoId, userId);
  const texto = String(conteudo || '').trim();
  if (!texto) {
    const err = new Error('Conteúdo do comentário é obrigatório.');
    err.status = 400;
    throw err;
  }
  const enc = encryptSensitiveFields('cartao_comentarios', { conteudo: texto });
  const result = await pool.query(
    `INSERT INTO cartao_comentarios (cartao_id, user_id, conteudo) VALUES ($1, $2, $3) RETURNING id, cartao_id, user_id, conteudo, created_at`,
    [cartaoId, userId, enc.conteudo ?? texto]
  );
  const row = result.rows[0];
  const userResult = await pool.query(`SELECT name FROM users WHERE id = $1`, [userId]);
  const userDec = decryptSensitiveFields('users', { name: userResult.rows[0]?.name });
  const comentDec = decryptSensitiveFields('cartao_comentarios', { conteudo: row.conteudo });
  return {
    ...row,
    conteudo: comentDec.conteudo ?? row.conteudo ?? '',
    user_name: userDec.name || 'Usuário',
  };
}

async function atuar(cartaoId, comentarioId, userId, conteudo) {
  await verificarAcesso(cartaoId, userId);
  const texto = String(conteudo || '').trim();
  if (!texto) {
    const err = new Error('Conteúdo do comentário é obrigatório.');
    err.status = 400;
    throw err;
  }
  const check = await pool.query(
    `SELECT id FROM cartao_comentarios WHERE id = $1 AND cartao_id = $2 AND user_id = $3`,
    [comentarioId, cartaoId, userId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Comentário não encontrado ou sem permissão para editar.');
    err.status = 404;
    throw err;
  }
  const enc = encryptSensitiveFields('cartao_comentarios', { conteudo: texto });
  const result = await pool.query(
    `UPDATE cartao_comentarios SET conteudo = $1 WHERE id = $2 RETURNING id, cartao_id, user_id, conteudo, created_at`,
    [enc.conteudo ?? texto, comentarioId]
  );
  const row = result.rows[0];
  const userResult = await pool.query(`SELECT name FROM users WHERE id = $1`, [userId]);
  const userDec = decryptSensitiveFields('users', { name: userResult.rows[0]?.name });
  const comentDec = decryptSensitiveFields('cartao_comentarios', { conteudo: row.conteudo });
  return {
    ...row,
    conteudo: comentDec.conteudo ?? row.conteudo ?? '',
    user_name: userDec.name || 'Usuário',
  };
}

async function excluir(cartaoId, comentarioId, userId) {
  await verificarAcesso(cartaoId, userId);
  const check = await pool.query(
    `SELECT id FROM cartao_comentarios WHERE id = $1 AND cartao_id = $2 AND user_id = $3`,
    [comentarioId, cartaoId, userId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Comentário não encontrado ou sem permissão para excluir.');
    err.status = 404;
    throw err;
  }
  await pool.query(`DELETE FROM cartao_comentarios WHERE id = $1`, [comentarioId]);
}

async function verificarAcesso(cartaoId, _userId) {
  // Carteira do escritório (1 banco = 1 tenant): qualquer usuário autorizado
  // no escritório acessa qualquer cartão. Não filtrar por cartoes.user_id.
  const check = await pool.query(`SELECT 1 FROM cartoes WHERE id = $1`, [cartaoId]);
  if (check.rows.length === 0) {
    const err = new Error('Cartão não encontrado ou sem permissão.');
    err.status = 404;
    throw err;
  }
}

module.exports = {
  listar,
  criar,
  atuar,
  excluir,
};
