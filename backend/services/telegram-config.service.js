/**
 * Configuração Telegram por escritório (token) e por usuário (chat_id + opt-ins).
 */
const {
  encryptSensitiveFields,
  decryptSensitiveFields,
} = require('../utils/encryptFields');
const { mascararToken } = require('./telegram.service');

function limparChatId(val) {
  const s = String(val || '').trim();
  if (!s) return null;
  return s.replace(/\D/g, '') || s;
}

async function obterConfig(centralPool, escritorioId, userId) {
  const escRes = await centralPool.query(
    `SELECT telegram_bot_token, telegram_ativo, telegram_digest_mode, telegram_interval_min
     FROM escritorios WHERE id = $1 LIMIT 1`,
    [escritorioId]
  );

  let userRes;
  try {
    userRes = await centralPool.query(
      `SELECT telegram_chat_id, telegram_notificacoes_ativo, telegram_noticias_ativo
       FROM users WHERE id = $1 AND escritorio_id = $2 LIMIT 1`,
      [userId, escritorioId]
    );
  } catch (err) {
    if (!/telegram_noticias_ativo/i.test(String(err.message || ''))) throw err;
    userRes = await centralPool.query(
      `SELECT telegram_chat_id, telegram_notificacoes_ativo
       FROM users WHERE id = $1 AND escritorio_id = $2 LIMIT 1`,
      [userId, escritorioId]
    );
  }

  const escRow = decryptSensitiveFields('escritorios', escRes.rows[0] || {});
  const userRow = decryptSensitiveFields('users', userRes.rows[0] || {});

  const tokenRaw = escRow.telegram_bot_token || null;
  const tokenConfigurado = Boolean(tokenRaw && String(tokenRaw).trim());

  return {
    tokenConfigurado,
    botToken: tokenConfigurado ? String(tokenRaw).trim() : '',
    tokenMascarado: tokenConfigurado ? mascararToken(tokenRaw) : null,
    roboAtivo: Boolean(escRes.rows[0]?.telegram_ativo),
    digestMode: escRes.rows[0]?.telegram_digest_mode || 'resumo',
    intervalMin: escRes.rows[0]?.telegram_interval_min || 60,
    chatId: userRow.telegram_chat_id || '',
    notificacoesAtivo: Boolean(userRes.rows[0]?.telegram_notificacoes_ativo),
    /** Opt-in do Radar Contábil (notícias) no Telegram. */
    noticiasAtivo: Boolean(userRes.rows[0]?.telegram_noticias_ativo),
    podeEditarToken: true,
  };
}

async function salvarConfig(centralPool, escritorioId, userId, payload = {}) {
  const escPatch = {};
  const userPatch = {};

  if (payload.roboAtivo !== undefined) {
    escPatch.telegram_ativo = !!payload.roboAtivo;
  }
  if (payload.digestMode && ['resumo', 'por_empresa'].includes(payload.digestMode)) {
    escPatch.telegram_digest_mode = payload.digestMode;
  }

  const botToken = String(payload.botToken || '').trim();
  if (botToken) {
    escPatch.telegram_bot_token = botToken;
  }
  if (payload.removerBotToken) {
    escPatch.telegram_bot_token = null;
  }

  if (payload.chatId !== undefined) {
    userPatch.telegram_chat_id = limparChatId(payload.chatId);
  }
  if (payload.notificacoesAtivo !== undefined) {
    userPatch.telegram_notificacoes_ativo = !!payload.notificacoesAtivo;
  }
  if (payload.noticiasAtivo !== undefined) {
    userPatch.telegram_noticias_ativo = !!payload.noticiasAtivo;
  }

  if (Object.keys(escPatch).length) {
    const enc = encryptSensitiveFields('escritorios', escPatch);
    const cols = Object.keys(enc);
    const vals = Object.values(enc);
    const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
    await centralPool.query(
      `UPDATE escritorios SET ${sets}, updated_at = NOW() WHERE id = $1`,
      [escritorioId, ...vals]
    );
  }

  if (Object.keys(userPatch).length) {
    const enc = encryptSensitiveFields('users', userPatch);
    const cols = Object.keys(enc);
    const vals = Object.values(enc);
    const sets = cols.map((c, i) => `${c} = $${i + 3}`).join(', ');
    try {
      await centralPool.query(
        `UPDATE users SET ${sets} WHERE id = $1 AND escritorio_id = $2`,
        [userId, escritorioId, ...vals]
      );
    } catch (err) {
      if (!/telegram_noticias_ativo/i.test(String(err.message || ''))) throw err;
      // Coluna ainda não migrada — grava o restante sem notícias
      delete enc.telegram_noticias_ativo;
      const cols2 = Object.keys(enc);
      if (!cols2.length) return obterConfig(centralPool, escritorioId, userId);
      const vals2 = Object.values(enc);
      const sets2 = cols2.map((c, i) => `${c} = $${i + 3}`).join(', ');
      await centralPool.query(
        `UPDATE users SET ${sets2} WHERE id = $1 AND escritorio_id = $2`,
        [userId, escritorioId, ...vals2]
      );
    }
  }

  return obterConfig(centralPool, escritorioId, userId);
}

async function obterTokenEscritorio(centralPool, escritorioId) {
  const r = await centralPool.query(
    `SELECT telegram_bot_token, telegram_ativo, telegram_digest_mode, telegram_interval_min, database_name, slug
     FROM escritorios WHERE id = $1 LIMIT 1`,
    [escritorioId]
  );
  if (!r.rows[0]) return null;
  const row = decryptSensitiveFields('escritorios', r.rows[0]);
  return {
    token: row.telegram_bot_token || null,
    ativo: Boolean(r.rows[0].telegram_ativo),
    digestMode: r.rows[0].telegram_digest_mode || 'resumo',
    intervalMin: r.rows[0].telegram_interval_min || 60,
    databaseName: r.rows[0].database_name,
    slug: r.rows[0].slug,
  };
}

async function listarDestinatarios(centralPool, escritorioId) {
  const r = await centralPool.query(
    `SELECT id, telegram_chat_id, telegram_notificacoes_ativo
     FROM users
     WHERE escritorio_id = $1 AND telegram_notificacoes_ativo = true`,
    [escritorioId]
  );
  return r.rows
    .map((row) => {
      const dec = decryptSensitiveFields('users', row);
      return {
        userId: row.id,
        chatId: dec.telegram_chat_id,
      };
    })
    .filter((u) => u.chatId);
}

/** Destinatários que optaram por notícias (Radar Contábil). */
async function listarDestinatariosNoticias(centralPool, escritorioId) {
  let r;
  try {
    r = await centralPool.query(
      `SELECT id, telegram_chat_id, telegram_noticias_ativo
       FROM users
       WHERE escritorio_id = $1 AND telegram_noticias_ativo = true`,
      [escritorioId]
    );
  } catch (err) {
    if (/telegram_noticias_ativo/i.test(String(err.message || ''))) return [];
    throw err;
  }
  return r.rows
    .map((row) => {
      const dec = decryptSensitiveFields('users', row);
      return {
        userId: row.id,
        chatId: dec.telegram_chat_id,
      };
    })
    .filter((u) => u.chatId);
}

async function listarEscritoriosComRobo(centralPool) {
  const r = await centralPool.query(
    `SELECT id, slug, database_name, telegram_ativo, telegram_digest_mode, telegram_interval_min, telegram_bot_token
     FROM escritorios
     WHERE status = 'ativo' AND telegram_ativo = true AND telegram_bot_token IS NOT NULL`
  );
  return r.rows.map((row) => {
    const dec = decryptSensitiveFields('escritorios', row);
    return {
      id: row.id,
      slug: row.slug,
      databaseName: row.database_name,
      digestMode: row.telegram_digest_mode || 'resumo',
      intervalMin: row.telegram_interval_min || 60,
      token: dec.telegram_bot_token,
    };
  }).filter((e) => e.token);
}

/** Escritórios com token (mesmo com robô de obrigações desligado) — para notícias. */
async function listarEscritoriosComToken(centralPool) {
  const r = await centralPool.query(
    `SELECT id, slug, database_name, telegram_bot_token
     FROM escritorios
     WHERE status = 'ativo' AND telegram_bot_token IS NOT NULL`
  );
  return r.rows.map((row) => {
    const dec = decryptSensitiveFields('escritorios', row);
    return {
      id: row.id,
      slug: row.slug,
      databaseName: row.database_name,
      token: dec.telegram_bot_token,
    };
  }).filter((e) => e.token);
}

module.exports = {
  obterConfig,
  salvarConfig,
  obterTokenEscritorio,
  listarDestinatarios,
  listarDestinatariosNoticias,
  listarEscritoriosComRobo,
  listarEscritoriosComToken,
  limparChatId,
};
