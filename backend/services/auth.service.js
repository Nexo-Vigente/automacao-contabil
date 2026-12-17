/**
 * 🔐 AUTH SERVICE
 * Gerenciamento de usuários, sessões e autenticação.
 * users/user_sessions vivem na CENTRAL (plataforma_central).
 * ID público do usuário: id_hash (SHA-512), não expõe id numérico.
 */

const crypto = require('crypto');
const { poolCentral } = require('../config/database');
const jwt = require('jsonwebtoken');
const { sanitizeEmail, sanitizeName, sanitizeText } = require('../utils/sanitize');
const { encryptSensitiveFields, decryptSensitiveFields } = require('../utils/encryptFields');
const { exigirEmailAutorizado, EmailNaoAutorizadoError } = require('../nucleo/seguranca/email-autorizado');
const segredos = require('../nucleo/seguranca/segredos');

const PESQUISAS_LIBERADAS = parseInt(process.env.CHAT_MESSAGES_LIMIT, 10) || 60;

const BORDER = '════════════════════════════════════════════════════════════════════';

function logAuthSuccess(req, user, isNewAccount, provider) {
  const tipo = isNewAccount ? '🆕 NOVA CONTA CRIADA' : '🔐 LOGIN — USUÁRIO EXISTENTE';
  const ip = req?.ip || req?.connection?.remoteAddress || req?.headers?.['x-forwarded-for'] || '—';
  const ua = (req?.headers?.['user-agent'] || '—').substring(0, 60);

  const lines = [
    '', '', '', BORDER, BORDER, '',
    `  ${tipo} — ${provider}`, '',
    `  📧 Email:      ${user?.email || '—'}`,
    `  👤 id_hash:    ${(user?.id_hash || '').substring(0, 16)}...`,
    `  📅 Data:       ${new Date().toLocaleString('pt-BR')}`, '',
    `  🌐 IP:         ${ip}`,
    `  📱 User-Agent: ${ua}`, '',
    ...(isNewAccount ? [`  🔍 Pesquisas:   ${PESQUISAS_LIBERADAS}/mês`, ''] : []),
    '', BORDER, BORDER, '', '', '',
  ];

  lines.forEach((line) => console.log(line));
}

function generateIdHash(googleId, appleId, email) {
  const secret = segredos.obter('JWT_SECRET') || '';
  const salt = crypto.randomBytes(16).toString('hex');
  const str = [googleId || '', appleId || '', email, secret, salt].join('|');
  return crypto.createHash('sha512').update(str).digest('hex');
}

async function createOrUpdateGoogleUser(googleData, tenant) {
  if (!tenant?.id) {
    throw new Error('Escritório (tenant) não informado no login');
  }

  const client = await poolCentral.connect();

  try {
    const { googleId, email, name, picture } = googleData;
    const cleanEmail = sanitizeEmail(email);
    const cleanName = sanitizeName(name);
    const cleanPicture = sanitizeText(picture, 500);
    const escritorioId = tenant.id;

    exigirEmailAutorizado(tenant, cleanEmail);

    const existingUser = await client.query(
      'SELECT * FROM users WHERE escritorio_id = $1 AND (google_id = $2 OR email = $3)',
      [escritorioId, googleId, cleanEmail]
    );

    if (existingUser.rows.length > 0) {
      const encUser = encryptSensitiveFields('users', { name: cleanName, picture: cleanPicture });
      const updated = await client.query(
        `UPDATE users
         SET name = $1, picture = $2, last_login = NOW(), google_id = $3
         WHERE escritorio_id = $4 AND email = $5
         RETURNING *`,
        [encUser.name ?? cleanName, encUser.picture ?? cleanPicture, googleId, escritorioId, cleanEmail]
      );
      return { user: decryptSensitiveFields('users', updated.rows[0]), isNewAccount: false };
    }

    const idHash = generateIdHash(googleId, null, cleanEmail);
    const encUser = encryptSensitiveFields('users', { name: cleanName, picture: cleanPicture });
    const maxCompanies = tenant.max_companies ?? (parseInt(process.env.MAX_COMPANIES_PER_USER, 10) || 10);
    const newUser = await client.query(
      `INSERT INTO users (id_hash, escritorio_id, google_id, email, name, picture, max_companies, created_at, last_login)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       RETURNING *`,
      [idHash, escritorioId, googleId, cleanEmail, encUser.name ?? cleanName, encUser.picture ?? cleanPicture, maxCompanies]
    );
    return { user: decryptSensitiveFields('users', newUser.rows[0]), isNewAccount: true };
  } catch (error) {
    if (error instanceof EmailNaoAutorizadoError) throw error;
    console.error('❌ ERRO NA AUTENTICAÇÃO GOOGLE:', error.message);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Espelha o usuário da CENTRAL na tabela `users` do TENANT (mesmo id).
 *
 * Por quê existe: no desktop várias tabelas do tenant ainda têm FK para `users`
 * local legado. O login grava só na CENTRAL — sem esta linha o INSERT em
 * cartões/comentários quebra. No Cérebro as FKs foram removidas; aqui ainda
 * precisamos do espelho mínimo.
 *
 * O QUE NÃO FAZ (modelo Cérebro — inegociável):
 * - NÃO cria quadro
 * - NÃO semeia cartões
 * - NÃO clona carteira por usuário
 * Cartão nasce só no CADASTRO da empresa (1× por empresa_id).
 *
 * Upsert por e-mail: migrados mantêm id antigo (FKs); novos usam id da central.
 * Best-effort: nunca derruba o login.
 */
async function espelharUserNoTenant(user, tenantPool) {
  if (!user?.id || !tenantPool) return;
  try {
    // picture fica de fora: cifrada estoura o varchar(500) do tenant e é cosmética (a UI usa a da central)
    const enc = encryptSensitiveFields('users', { name: user.name });
    await tenantPool.query(
      `INSERT INTO users (id, id_hash, google_id, apple_id, email, name, created_at, last_login)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       ON CONFLICT (email) DO UPDATE
         SET id_hash = EXCLUDED.id_hash,
             google_id = COALESCE(EXCLUDED.google_id, users.google_id),
             apple_id = COALESCE(EXCLUDED.apple_id, users.apple_id),
             name = EXCLUDED.name,
             last_login = NOW()`,
      [user.id, user.id_hash, user.google_id || null, user.apple_id || null, user.email,
       enc.name ?? user.name ?? null]
    );
    await tenantPool.query(
      `SELECT setval(pg_get_serial_sequence('users','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM users), $1), true)`,
      [user.id]
    );
  } catch (e) {
    console.error('[Auth] espelharUserNoTenant falhou (login segue):', e.message);
  }
}

async function createOrUpdateAppleUser(appleData, additionalData = {}, tenant) {
  if (!tenant?.id) {
    throw new Error('Escritório (tenant) não informado no login');
  }

  const client = await poolCentral.connect();

  try {
    const { appleId, email } = appleData;
    const { name } = additionalData;
    const cleanEmail = sanitizeEmail(email);
    const cleanName = name ? sanitizeName(name) : null;
    const escritorioId = tenant.id;

    exigirEmailAutorizado(tenant, cleanEmail);

    const existingUser = await client.query(
      'SELECT * FROM users WHERE escritorio_id = $1 AND (apple_id = $2 OR email = $3)',
      [escritorioId, appleId, cleanEmail]
    );

    if (existingUser.rows.length > 0) {
      const encUser = encryptSensitiveFields('users', { name: cleanName || existingUser.rows[0].name });
      const updated = await client.query(
        `UPDATE users
         SET last_login = NOW(), apple_id = $1, name = COALESCE($2, name)
         WHERE escritorio_id = $3 AND email = $4
         RETURNING *`,
        [appleId, encUser.name ?? cleanName, escritorioId, cleanEmail]
      );
      return { user: decryptSensitiveFields('users', updated.rows[0]), isNewAccount: false };
    }

    const idHash = generateIdHash(null, appleId, cleanEmail);
    const encUser = encryptSensitiveFields('users', { name: cleanName || 'Usuário Apple' });
    const maxCompanies = tenant.max_companies ?? (parseInt(process.env.MAX_COMPANIES_PER_USER, 10) || 10);
    const newUser = await client.query(
      `INSERT INTO users (id_hash, escritorio_id, apple_id, email, name, max_companies, created_at, last_login)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       RETURNING *`,
      [idHash, escritorioId, appleId, cleanEmail, encUser.name ?? cleanName ?? 'Usuário Apple', maxCompanies]
    );
    return { user: decryptSensitiveFields('users', newUser.rows[0]), isNewAccount: true };
  } catch (error) {
    if (error instanceof EmailNaoAutorizadoError) throw error;
    console.error('❌ Erro ao criar/atualizar usuário Apple:', error.message);
    throw error;
  } finally {
    client.release();
  }
}

function generateJWT(user, tenant = null) {
  const payload = {
    userId: user.id_hash,
    googleId: user.google_id || null,
    appleId: user.apple_id || null,
    email: user.email,
    name: user.name,
    escritorioId: tenant?.id || user.escritorio_id || null,
    tenantSlug: tenant?.slug || null,
  };

  const expiresIn = process.env.JWT_EXPIRES_IN || '7d';
  return jwt.sign(payload, segredos.obter('JWT_SECRET'), { expiresIn });
}

/** Converte '2d' / '6h' / '90m' / '30s' em ms (mesmo formato do jsonwebtoken). */
function expiresInToMs(expiresIn) {
  const m = String(expiresIn || '').trim().match(/^(\d+)\s*([smhd])$/i);
  if (!m) return 7 * 24 * 60 * 60 * 1000;
  const n = parseInt(m[1], 10);
  const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2].toLowerCase()];
  return n * (unit || 3_600_000);
}

async function createSession(userId, jwtToken, metadata = {}) {
  const client = await poolCentral.connect();
  try {
    const { ipAddress, userAgent } = metadata;
    const expiresIn = process.env.JWT_EXPIRES_IN || '7d';
    const expiresAt = new Date(Date.now() + expiresInToMs(expiresIn));
    await client.query(
      `INSERT INTO user_sessions (user_id, jwt_token, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, jwtToken, ipAddress, userAgent, expiresAt]
    );
  } catch (error) {
    // Sem sessão gravada o token não passaria no validateJWT: falha o login aqui,
    // em vez de entregar um token que não funciona.
    console.error('❌ Erro ao criar sessão:', error.message);
    throw error;
  } finally {
    client.release();
  }
}

/** Sessão ainda aberta para este token (o logout apaga a linha). */
async function sessaoAtiva(jwtToken) {
  const r = await poolCentral.query(
    'SELECT 1 FROM user_sessions WHERE jwt_token = $1 AND expires_at > NOW() LIMIT 1',
    [jwtToken]
  );
  return r.rowCount > 0;
}

async function getUserById(userId) {
  const result = await poolCentral.query('SELECT * FROM users WHERE id = $1', [userId]);
  const row = result.rows[0] || null;
  return row ? decryptSensitiveFields('users', row) : null;
}

async function getUserByIdHash(idHash) {
  if (!idHash || typeof idHash !== 'string') return null;
  const result = await poolCentral.query('SELECT * FROM users WHERE id_hash = $1', [idHash.trim()]);
  const row = result.rows[0] || null;
  return row ? decryptSensitiveFields('users', row) : null;
}

async function getUserByEmail(email) {
  const cleanEmail = sanitizeEmail(email);
  const result = await poolCentral.query('SELECT * FROM users WHERE email = $1', [cleanEmail]);
  const row = result.rows[0] || null;
  return row ? decryptSensitiveFields('users', row) : null;
}

const CHAT_MESSAGES_LIMIT = parseInt(process.env.CHAT_MESSAGES_LIMIT, 10) || 60;

async function ensureMonthlyReset(userId) {
  try {
    const row = await poolCentral.query('SELECT last_reset_month FROM users WHERE id = $1', [userId]);
    if (row.rows.length === 0) return;
    const lastReset = row.rows[0].last_reset_month;
    if (!lastReset) return;
    const hoje = new Date();
    const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
    const lastResetStr = new Date(lastReset).toISOString().slice(0, 7);
    if (lastResetStr !== mesAtual) {
      await poolCentral.query(
        'UPDATE users SET chat_messages_used = 0, last_reset_month = CURRENT_DATE WHERE id = $1',
        [userId]
      );
    }
  } catch (e) {
    // coluna pode não existir em DBs antigos
  }
}

async function getChatConsumption(userId) {
  await ensureMonthlyReset(userId);
  const result = await poolCentral.query(
    'SELECT chat_messages_used, COALESCE(chat_messages_limit, $1) as chat_messages_limit FROM users WHERE id = $2',
    [CHAT_MESSAGES_LIMIT, userId]
  );
  if (result.rows.length === 0) return null;
  const { chat_messages_used, chat_messages_limit } = result.rows[0];
  const used = parseInt(chat_messages_used, 10) || 0;
  const limit = parseInt(chat_messages_limit, 10) || CHAT_MESSAGES_LIMIT;
  return { used, limit, remaining: Math.max(0, limit - used) };
}

async function canSendChatMessage(userId) {
  const c = await getChatConsumption(userId);
  return c && c.remaining > 0;
}

async function incrementChatMessagesUsed(userId) {
  await ensureMonthlyReset(userId);
  await poolCentral.query(
    'UPDATE users SET chat_messages_used = COALESCE(chat_messages_used, 0) + 1 WHERE id = $1',
    [userId]
  );
}

async function invalidateSession(jwtToken) {
  await poolCentral.query('DELETE FROM user_sessions WHERE jwt_token = $1', [jwtToken]);
}

async function cleanupExpiredSessions() {
  const result = await poolCentral.query('DELETE FROM user_sessions WHERE expires_at < NOW()');
  console.log(`🧹 ${result.rowCount} sessões expiradas removidas`);
}

/** LGPD — remove usuário da central (dados de empresa ficam no banco tenant). */
async function deleteUserByIdHash(idHash) {
  const result = await poolCentral.query('DELETE FROM users WHERE id_hash = $1 RETURNING id', [idHash]);
  if (result.rowCount === 0) {
    return { success: false, message: 'Usuário não encontrado' };
  }
  return { success: true, message: 'Conta excluída com sucesso' };
}

module.exports = {
  logAuthSuccess,
  createOrUpdateGoogleUser,
  createOrUpdateAppleUser,
  espelharUserNoTenant,
  generateJWT,
  createSession,
  getUserById,
  getUserByIdHash,
  getUserByEmail,
  getChatConsumption,
  canSendChatMessage,
  incrementChatMessagesUsed,
  invalidateSession,
  sessaoAtiva,
  cleanupExpiredSessions,
  deleteUserByIdHash,
  EmailNaoAutorizadoError,
};
