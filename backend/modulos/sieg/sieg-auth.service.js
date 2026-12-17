/**
 * JWT do sistema integrador (SIEG).
 *
 * Client ID + Secret são da PLATAFORMA (mesmos para todos os escritórios) e vêm
 * do .env. O JWT identifica o NOSSO sistema; quem identifica o escritório é a
 * API Key (uma por tenant, ver sieg-config.service.js).
 *
 * Validade: 24 h. O token é cacheado em memória e renovado PROATIVAMENTE antes
 * de vencer — nunca no 401. Motivo: uma varredura longa pagina por dezenas de
 * minutos e não pode quebrar no meio porque o token virou.
 *
 * Contrato medido em 04/08/2026 (docs/modulos/sieg.md §4.2):
 *   POST https://api.sieg.com/api/v1/create-jwt
 *   headers: X-Client-Id, X-Secret-Key
 *   body:    {}   ← obrigatório; sem body a API responde 411 Length Required
 *   retorno: o token como STRING JSON (vem entre aspas)
 */
const { SIEG_BASE_URL, postJson } = require('./sieg-http');

const VALIDADE_MS = 24 * 60 * 60 * 1000;
/** Renova com folga: some 30 min do fim para nenhuma paginação pegar token vencido. */
const FOLGA_MS = 30 * 60 * 1000;

let cache = null; // { token, expiraEm }
let emVoo = null; // dedupe: várias importações simultâneas geram 1 token só

function credenciais() {
  const clientId = (process.env.SIEG_CLIENT_ID || '').trim();
  const secretKey = (process.env.SIEG_SECRET_KEY || '').trim();
  return { clientId, secretKey };
}

function configurado() {
  const { clientId, secretKey } = credenciais();
  return !!(clientId && secretKey);
}

async function pedirToken() {
  const { clientId, secretKey } = credenciais();
  if (!clientId || !secretKey) {
    const e = new Error('Integração SIEG não configurada na plataforma (SIEG_CLIENT_ID / SIEG_SECRET_KEY).');
    e.status = 503;
    throw e;
  }

  // Body {} é obrigatório — sem ele a API devolve 411.
  const { status, texto } = await postJson(`${SIEG_BASE_URL}/create-jwt`, {}, {
    'X-Client-Id': clientId,
    'X-Secret-Key': secretKey,
  });

  if (status !== 200) {
    const e = new Error(
      status === 401
        ? 'Credenciais da plataforma recusadas pela SIEG (Client ID / Secret Key).'
        : `Falha ao gerar o token da SIEG (HTTP ${status}).`,
    );
    e.status = status === 401 ? 401 : 502;
    throw e;
  }

  // Vem como string JSON: "eyJhbGciOi..." — tirar as aspas.
  const token = String(texto || '').trim().replace(/^"|"$/g, '');
  if (!token || token.split('.').length !== 3) {
    const e = new Error('A SIEG não devolveu um JWT válido.');
    e.status = 502;
    throw e;
  }
  return token;
}

/**
 * Token válido, do cache quando possível.
 * @param {boolean} forcar ignora o cache (usar só depois de um 401 confirmado)
 */
async function getToken({ forcar = false } = {}) {
  const agora = Date.now();
  if (!forcar && cache && cache.expiraEm > agora) return cache.token;
  if (emVoo) return emVoo;

  emVoo = (async () => {
    try {
      const token = await pedirToken();
      cache = { token, expiraEm: Date.now() + VALIDADE_MS - FOLGA_MS };
      return token;
    } finally {
      emVoo = null;
    }
  })();

  return emVoo;
}

/** Descarta o cache — usar quando a API devolver 401 com token que julgávamos válido. */
function invalidar() {
  cache = null;
}

module.exports = { getToken, invalidar, configurado, credenciais };
