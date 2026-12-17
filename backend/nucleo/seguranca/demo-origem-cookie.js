const crypto = require('crypto');
const segredos = require('./segredos');

const PREFIXO = 'v1';
const CONTEXTO = 'ci-demo-origem-cookie:v1:';
const SLUG_RE = /^[a-z0-9-]{2,40}$/;

function chaveCookieDemo() {
  return segredos.obter('DEMO_COOKIE_SECRET') || segredos.obter('JWT_SECRET');
}

function assinatura(slug, chave) {
  return crypto.createHmac('sha256', chave)
    .update(`${CONTEXTO}${slug}`)
    .digest('base64url');
}

function assinarOrigemDemo(slug, chave = chaveCookieDemo()) {
  const normalizado = String(slug || '').toLowerCase().trim();
  if (!SLUG_RE.test(normalizado) || !chave) return '';
  return `${PREFIXO}.${normalizado}.${assinatura(normalizado, chave)}`;
}

function verificarOrigemDemo(valor, chave = chaveCookieDemo()) {
  if (!valor || !chave) return '';
  const partes = String(valor).split('.');
  if (partes.length !== 3 || partes[0] !== PREFIXO || !SLUG_RE.test(partes[1])) return '';
  const recebida = Buffer.from(partes[2], 'utf8');
  const esperada = Buffer.from(assinatura(partes[1], chave), 'utf8');
  if (recebida.length !== esperada.length || !crypto.timingSafeEqual(recebida, esperada)) return '';
  return partes[1];
}

module.exports = { assinarOrigemDemo, verificarOrigemDemo };
