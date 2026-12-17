/**
 * Lista modelos disponiveis na conta OpenAI (GET /v1/models).
 * Cache em memoria por chave API.
 */

const OpenAI = require('openai');
const segredos = require('../seguranca/segredos');

const TTL_MS = Number(process.env.CONSULTOR_MODELOS_CACHE_MS) || 60 * 60 * 1000;
const _cache = new Map();

function chaveCache(apiKey) {
  const k = apiKey || segredos.chaveOpenai();
  if (!k) return null;
  return `oai:${k.slice(-12)}`;
}

async function buscarIds(apiKey) {
  const chave = apiKey || segredos.chaveOpenai();
  if (!chave) return new Set();

  const ck = chaveCache(chave);
  const agora = Date.now();
  const hit = _cache.get(ck);
  if (hit && agora - hit.em < TTL_MS) return hit.ids;

  const client = new OpenAI({ apiKey: chave });
  const ids = new Set();
  let after;

  for (;;) {
    const page = await client.models.list({ limit: 100, after });
    for (const m of page.data || []) {
      if (m?.id) ids.add(m.id);
    }
    if (!page.has_more || !page.data?.length) break;
    after = page.data[page.data.length - 1].id;
  }

  _cache.set(ck, { ids, em: agora });
  return ids;
}

function limparCache(apiKey) {
  const ck = chaveCache(apiKey);
  if (ck) _cache.delete(ck);
}

module.exports = { buscarIds, limparCache, TTL_MS };
