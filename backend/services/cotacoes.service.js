const fetch = require('node-fetch');
const https = require('https');

const URL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL';
const CACHE_MS = 5 * 60 * 1000;

let cache = null;
const ipv4Agent = new https.Agent({ family: 4, keepAlive: true });

const ROTULOS = {
  USDBRL: 'DÓLAR',
  EURBRL: 'EURO',
  BTCBRL: 'BITCOIN',
};

function normalizar(payload) {
  return Object.entries(ROTULOS).map(([codigo, nome]) => {
    const item = payload[codigo];
    if (!item) return null;
    return {
      codigo,
      nome,
      valor: Number(item.bid),
      variacao: Number(item.pctChange),
      atualizadoEm: item.create_date || null,
    };
  }).filter((item) => item && Number.isFinite(item.valor));
}

async function listarCotacoes() {
  const agora = Date.now();
  if (cache && agora - cache.obtidoEm < CACHE_MS) return cache.dados;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let resposta;
    try {
      resposta = await fetch(URL, { signal: controller.signal, agent: ipv4Agent });
    } finally {
      clearTimeout(timeout);
    }
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const itens = normalizar(await resposta.json());
    if (!itens.length) throw new Error('resposta sem cotações válidas');
    const dados = { itens, fonte: 'AwesomeAPI', stale: false, obtidoEm: new Date().toISOString() };
    cache = { obtidoEm: agora, dados };
    return dados;
  } catch (erro) {
    if (cache) return { ...cache.dados, stale: true };
    const falha = new Error(`Cotações temporariamente indisponíveis: ${erro.message}`);
    falha.statusCode = 503;
    throw falha;
  }
}

module.exports = { listarCotacoes, normalizar };
