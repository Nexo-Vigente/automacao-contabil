'use strict';

const unzipper = require('unzipper');

const BASE_URL = 'https://api.sieg.com/api/v1';
const INTERVALOS_PADRAO = Object.freeze({
  'contar-xmls': 13000,
  'baixar-xmls': 31000,
  'baixar-eventos': 16000,
});

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function extrairZip(bytes) {
  const zip = await unzipper.Open.buffer(bytes);
  const arquivos = [];
  for (const entrada of zip.files) {
    if (entrada.type === 'Directory') continue;
    arquivos.push({ nome: entrada.path, bytes: Buffer.from(await entrada.buffer()) });
  }
  return arquivos;
}

function adicionarBase64(saida, valor, indice) {
  if (typeof valor !== 'string' || !valor.trim()) return;
  const texto = valor.trim();
  if (texto.startsWith('<')) {
    saida.push({ nome: `evento_${indice + 1}.xml`, bytes: Buffer.from(texto, 'utf8') });
    return;
  }
  const bytes = Buffer.from(texto.replace(/\s/g, ''), 'base64');
  if (bytes.length) saida.push({ nome: `evento_${indice + 1}.xml`, bytes });
}

function extrairEventosJson(bytes) {
  const texto = bytes.toString('utf8').trim();
  if (texto.startsWith('<')) return [{ nome: 'evento_1.xml', bytes: Buffer.from(bytes) }];
  const json = JSON.parse(texto);
  const dados = json?.Data ?? json?.data ?? json;
  const saida = [];
  const lista = typeof dados === 'string' && dados.includes(',') && !dados.trim().startsWith('PD')
    ? dados.split(',').map((item) => item.trim()).filter(Boolean)
    : (Array.isArray(dados) ? dados : [dados]);
  lista.forEach((item, indice) => {
    if (typeof item === 'string') adicionarBase64(saida, item, indice);
    else if (item && typeof item === 'object') {
      const bruto = item.Xml ?? item.xml ?? item.Base64 ?? item.base64 ?? item.Conteudo;
      if (Array.isArray(bruto)) bruto.forEach((valor, sub) => adicionarBase64(saida, valor, saida.length + sub));
      else adicionarBase64(saida, bruto, indice);
    }
  });
  return saida;
}

function criarTransporteHttpSieg({
  apiKey, clientId, secretKey, fetchImpl = globalThis.fetch,
  baseUrl = BASE_URL, intervalos = INTERVALOS_PADRAO, dormir = esperar,
} = {}) {
  if (!String(apiKey || '').trim()) throw new Error('IMPORTADOR_V2_SIEG_API_KEY_AUSENTE');
  if (!String(clientId || '').trim() || !String(secretKey || '').trim()) throw new Error('IMPORTADOR_V2_SIEG_CREDENCIAIS_AUSENTES');
  if (typeof fetchImpl !== 'function') throw new Error('IMPORTADOR_V2_SIEG_FETCH_AUSENTE');
  let token = null;
  let tokenExpiraEm = 0;
  const ultimaChamada = new Map();
  const filas = new Map();

  async function obterToken(forcar = false) {
    if (!forcar && token && tokenExpiraEm > Date.now()) return token;
    const resposta = await fetchImpl(`${baseUrl}/create-jwt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId, 'X-Secret-Key': secretKey },
      body: '{}',
    });
    if (resposta.status !== 200) throw new Error(`IMPORTADOR_V2_SIEG_JWT_HTTP_${resposta.status}`);
    token = String(await resposta.text()).trim().replace(/^"|"$/g, '');
    if (!token || token.split('.').length !== 3) throw new Error('IMPORTADOR_V2_SIEG_JWT_INVALIDO');
    tokenExpiraEm = Date.now() + (23.5 * 60 * 60 * 1000);
    return token;
  }

  async function chamar(endpoint, corpo, renovar = true) {
    const intervalo = Math.max(0, Number(intervalos[endpoint]) || 0);
    const espera = (ultimaChamada.get(endpoint) || 0) + intervalo - Date.now();
    if (espera > 0) await dormir(espera);
    try {
      const jwt = await obterToken(false);
      const resposta = await fetchImpl(`${baseUrl}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, 'X-API-Key': apiKey },
        body: JSON.stringify(corpo),
      });
      if (resposta.status === 401 && renovar) {
        await obterToken(true);
        return chamar(endpoint, corpo, false);
      }
      const bytes = Buffer.from(await resposta.arrayBuffer());
      if (resposta.status === 404) return { status: 404, arquivos: [] };
      if (resposta.status !== 200) return { status: resposta.status, erro: bytes.toString('utf8') };
      if (endpoint === 'contar-xmls') return { status: 200, dados: JSON.parse(bytes.toString('utf8')) };
      if (bytes.subarray(0, 2).toString() === 'PK') return { status: 200, arquivos: await extrairZip(bytes) };
      if (endpoint === 'baixar-eventos') return { status: 200, arquivos: extrairEventosJson(bytes) };
      throw new Error('IMPORTADOR_V2_SIEG_DOWNLOAD_NAO_ZIP');
    } finally {
      ultimaChamada.set(endpoint, Date.now());
    }
  }

  function enfileirar(endpoint, corpo) {
    const anterior = filas.get(endpoint) || Promise.resolve();
    const atual = anterior.then(() => chamar(endpoint, corpo));
    filas.set(endpoint, atual.then(() => undefined, () => undefined));
    return atual;
  }

  return Object.freeze({ executar: ({ endpoint, corpo }) => enfileirar(endpoint, corpo) });
}

module.exports = { criarTransporteHttpSieg, extrairZip, extrairEventosJson, BASE_URL, INTERVALOS_PADRAO };
