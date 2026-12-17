/**
 * Camada HTTP crua da SIEG + fila de throttle.
 *
 * Por que uma fila global: o /baixar-xmls aceita 2 requisições por MINUTO por
 * API Key, e ERRO TAMBÉM CONTA (um 429 foi observado após chamadas em excesso). Duas
 * importações simultâneas do mesmo escritório estouram o limite na hora.
 * A fila serializa por chave de limite e espaça as chamadas.
 *
 * NUNCA logar api_key, secret ou JWT.
 */
const SIEG_BASE_URL = 'https://api.sieg.com/api/v1';

/** Espaçamento por endpoint (ms). Medido/documentado em docs/modulos/sieg.md §5. */
const INTERVALO_MS = {
  'baixar-xmls': 31000, // 2/min → 30s + folga
  'contar-xmls': 13000, // 5/min
  'baixar-xml': 3200,   // 20/min
  'baixar-eventos': 16000, // conservador (doc não publica o teto)
  default: 3200,
};

const ultimaChamada = new Map(); // limiteKey -> timestamp
const filas = new Map();         // limiteKey -> Promise encadeada

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Serializa por `limiteKey` e respeita o intervalo mínimo entre chamadas.
 * limiteKey junta endpoint + escritório: escritórios diferentes têm API Keys
 * diferentes e não disputam o mesmo limite.
 */
function enfileirar(limiteKey, intervaloMs, fn) {
  const anterior = filas.get(limiteKey) || Promise.resolve();
  const proxima = anterior.then(async () => {
    const ultima = ultimaChamada.get(limiteKey) || 0;
    const espera = ultima + intervaloMs - Date.now();
    if (espera > 0) await sleep(espera);
    try {
      return await fn();
    } finally {
      ultimaChamada.set(limiteKey, Date.now());
    }
  });
  // Não deixa a cadeia morrer por rejeição de uma chamada anterior.
  filas.set(limiteKey, proxima.then(() => undefined, () => undefined));
  return proxima;
}

/** POST JSON simples, sem throttle — usado só pelo create-jwt. */
async function postJson(url, body, headers = {}) {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body ?? {}),
  });
  return { status: resp.status, texto: await resp.text() };
}

/**
 * Chamada autenticada a um endpoint da SIEG, com throttle e backoff no 429.
 * Devolve { status, buffer, contentType } — o corpo cru, porque o /baixar-xmls
 * responde ZIP BINÁRIO (não base64, apesar da doc oficial dizer o contrário).
 */
async function postSieg(endpoint, body, { jwt, apiKey, limiteKey, tentativas = 3 }) {
  const intervalo = INTERVALO_MS[endpoint] ?? INTERVALO_MS.default;
  const chave = `${endpoint}:${limiteKey || 'global'}`;

  return enfileirar(chave, intervalo, async () => {
    let backoff = intervalo;
    for (let i = 0; i < tentativas; i += 1) {
      const resp = await fetch(`${SIEG_BASE_URL}/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
          'X-API-Key': apiKey,
        },
        body: JSON.stringify(body ?? {}),
      });

      if (resp.status === 429 && i < tentativas - 1) {
        await sleep(backoff);
        backoff *= 2;
        continue;
      }

      const buffer = Buffer.from(await resp.arrayBuffer());
      return { status: resp.status, buffer, contentType: resp.headers.get('content-type') || '' };
    }
    const e = new Error('A SIEG recusou por excesso de requisições (429) mesmo após as tentativas.');
    e.status = 429;
    throw e;
  });
}

/** Corpo de erro da SIEG vem em JSON: { IsSuccess, ErrorMessage, StatusCode, ... } */
function mensagemErro(buffer, status) {
  try {
    const j = JSON.parse(buffer.toString('utf8'));
    const msg = j.ErrorMessage || j.Message
      || (Array.isArray(j.Errors) && j.Errors.map((e) => e.Message).filter(Boolean).join(' · '));
    if (msg) return msg;
  } catch { /* corpo não-JSON */ }
  return `A SIEG respondeu HTTP ${status}.`;
}

module.exports = { SIEG_BASE_URL, postJson, postSieg, mensagemErro, INTERVALO_MS };
