/**
 * JWT traz user_id do banco CENTRAL; várias FKs do tenant apontam para
 * `users` local (ids diferentes). Se o id não existir no tenant → NULL.
 */
const { pool } = require('../../config/database');

const _cache = new Map();

async function resolveUserIdParaNota(userId, db = pool) {
  if (userId == null || userId === '') return null;
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return null;
  if (_cache.has(id)) return _cache.get(id);
  try {
    const r = await db.query('SELECT 1 FROM users WHERE id = $1 LIMIT 1', [id]);
    const ok = r.rows[0] ? id : null;
    _cache.set(id, ok);
    return ok;
  } catch {
    _cache.set(id, null);
    return null;
  }
}

module.exports = { resolveUserIdParaNota };
