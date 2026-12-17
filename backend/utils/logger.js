/**
 * Logger padronizado — todos os logs entre separadores
 * Permite monitorar quem faz o quê (user id, token ativo, IP, etc.)
 */

const jwt = require('jsonwebtoken');

const SEP = '============================================================';
const LINE_THICK = '============================================================';

/**
 * Extrai email/nome do req.user ou, se ainda não autenticou, do payload do JWT (sem validar).
 * @param {object} req
 * @returns {{ userId: string|number|null, email: string, name: string, tokenPreview?: boolean }}
 */
function usuarioDoRequest(req) {
  if (!req) {
    return { userId: null, email: '—', name: '—' };
  }
  if (req.user) {
    return {
      userId: req.userId ?? req.user.id ?? null,
      email: req.user.email || '—',
      name: req.user.name || '—',
    };
  }
  const auth = req.headers?.authorization;
  if (!auth?.startsWith('Bearer ')) {
    return { userId: null, email: '—', name: '—' };
  }
  try {
    const decoded = jwt.decode(auth.slice(7).trim());
    if (!decoded || typeof decoded !== 'object') {
      return { userId: null, email: '—', name: '—' };
    }
    const idHash = decoded.userId ? String(decoded.userId) : null;
    return {
      userId: idHash ? `${idHash.slice(0, 12)}…` : null,
      email: decoded.email || '—',
      name: decoded.name || '—',
      tokenPreview: true,
    };
  } catch {
    return { userId: null, email: '—', name: '—' };
  }
}

/**
 * Imprime um bloco de linhas entre separadores.
 * @param {string[]} lines - Linhas a exibir (cada uma é impressa com console.log)
 */
function block(lines) {
  const arr = Array.isArray(lines) ? lines : [lines];
  console.log(SEP);
  arr.forEach(line => console.log(line));
  console.log(SEP);
}

/**
 * Monta contexto da requisição (quem, token, IP, user-agent) com emojis.
 * @param {object} req - Objeto request do Express (pode ser null)
 * @returns {string[]} Linhas de contexto
 */
function requestContext(req) {
  if (!req) return [];
  const u = usuarioDoRequest(req);
  const hasToken = !!(req.headers?.authorization?.startsWith('Bearer '));
  const ip = req.ip || req.connection?.remoteAddress || req.headers?.['x-forwarded-for'] || '—';
  const ua = (req.headers['user-agent'] || '—').substring(0, 70);
  const methodPath = `${req.method} ${req.originalUrl || req.path}`;
  const emailLinha = u.tokenPreview && !req.user
    ? `${u.email} (do token, pré-auth)`
    : u.email;
  return [
    `👤 User ID: ${u.userId ?? '—'}`,
    `📧 Email: ${emailLinha}`,
    `📝 Nome: ${u.name}`,
    `🔑 Token ativo: ${hasToken ? 'sim' : 'não'}`,
    `🌐 IP: ${ip}`,
    `📱 User-Agent: ${ua}`,
    `📍 Request: ${methodPath}`,
  ];
}

/**
 * Imprime log de requisição padronizado: separador + contexto (quem, token, IP) + linhas customizadas + separador.
 * @param {object} req - Objeto request do Express (opcional)
 * @param {string} scope - Nome do contexto (ex: IA_CHAT, AUTH_LOGIN, EMPRESAS_LIST)
 * @param {string[]} lines - Linhas adicionais do log
 */
function request(req, scope, lines) {
  const timestamp = new Date().toISOString();
  const header = [`🕐 [${scope}] ${timestamp}`, ...requestContext(req)];
  const all = header.length > 1 ? [...header, '', ...(Array.isArray(lines) ? lines : [lines])] : [...header, ...(Array.isArray(lines) ? lines : [lines])];
  block(all);
}

/**
 * Log enxuto pós-auth — uma linha por request autenticado.
 * Desative com LOG_ACESSO=0 no .env.
 * @param {object} req
 */
function acesso(req) {
  if (process.env.LOG_ACESSO === '0') return;
  if (!req || req.method === 'OPTIONS') return;
  const u = usuarioDoRequest(req);
  const email = u.email || '—';
  const nome = u.name && u.name !== '—' ? u.name : null;
  const quem = nome ? `${nome} <${email}>` : email;
  const uid = req.userId ?? req.user?.id ?? '—';
  console.log(`✅ [uid:${uid}] ${quem} · ${req.method} ${req.originalUrl || req.path}`);
}

/**
 * Log de erro (também entre separadores).
 * @param {string} scope - Contexto do erro
 * @param {string} message - Mensagem
 * @param {object} req - Request (opcional)
 */
function error(scope, message, req = null) {
  const ctx = req ? requestContext(req) : [];
  block([`❌ [${scope}] ERRO`, new Date().toISOString(), ...ctx, message]);
}

/**
 * Log de aviso (não fatal).
 * @param {string} scope - Contexto
 * @param {string} message - Mensagem
 */
function warn(scope, message) {
  block([`⚠️ [${scope}]`, new Date().toISOString(), message]);
}

module.exports = {
  SEP,
  LINE_THICK,
  block,
  usuarioDoRequest,
  requestContext,
  request,
  error,
  warn,
  acesso,
};
