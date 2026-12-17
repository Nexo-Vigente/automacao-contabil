/**
 * Lista modelos disponiveis na conta Anthropic (GET /v1/models).
 * Cache em memoria por chave API — evita bater na API a cada /config.
 */

const Anthropic = require('@anthropic-ai/sdk');
const segredos = require('../seguranca/segredos');

const TTL_MS = Number(process.env.CONSULTOR_MODELOS_CACHE_MS) || 60 * 60 * 1000;
const _cache = new Map();

function chaveCache(apiKey) {
  const k = apiKey || segredos.chaveAnthropic();
  if (!k) return null;
  return k.slice(-12);
}

async function buscarIds(apiKey) {
  const chave = apiKey || segredos.chaveAnthropic();
  if (!chave) return new Set();

  const ck = chaveCache(chave);
  const agora = Date.now();
  const hit = _cache.get(ck);
  if (hit && agora - hit.em < TTL_MS) return hit.ids;

  const client = new Anthropic({ apiKey: chave });
  const ids = new Set();
  let pagina = await client.models.list({ limit: 1000 });

  while (true) {
    for (const m of pagina.data || []) {
      if (m?.id) ids.add(m.id);
    }
    if (!pagina.hasNextPage()) break;
    pagina = await pagina.getNextPage();
  }

  _cache.set(ck, { ids, em: agora });
  return ids;
}

function limparCache(apiKey) {
  const ck = chaveCache(apiKey);
  if (ck) _cache.delete(ck);
}

module.exports = { buscarIds, limparCache, TTL_MS };
