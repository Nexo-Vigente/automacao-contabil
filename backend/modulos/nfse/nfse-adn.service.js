/**
 * Client do ADN (Ambiente de Dados Nacional da NFS-e) — distribuição de DFe.
 * GRÁTIS (R$ 0): sem token/consumer key; autentica por mTLS com o certificado A1 da empresa.
 * Puxa por NSU (sequencial), igual à distribuição de NF-e. Path validado em jun/2026: /DFe/{nsu}.
 *
 * Uso: await sincronizar({ pfxBuffer, senha, desdeNsu, homolog }) → { xmls, ultimoNsu, status, erro, completo }.
 */
const https = require('https');
const tls = require('tls');
const zlib = require('zlib');
const fetch = require('node-fetch');
const { bloquearRedeExternaNoDemo } = require('../../nucleo/tenant/demo-guard');
const { extractPemFromPfx } = require('../../utils/pfxParse');

const PROD_BASE = 'https://adn.nfse.gov.br/contribuintes';
const HOM_BASE = 'https://adn.producaorestrita.nfse.gov.br/contribuintes';
const SLEEP_MS = Number(process.env.ADN_SLEEP_MS || 2500);
const MAX_429 = 4;
const MAX_PAGES = Number(process.env.ADN_MAX_PAGES || 25);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createAgent(pfxBuffer, senha) {
  const pass = senha || '';
  // 1) tenta o PFX direto (certs modernos). Valida na criação do contexto p/ pegar erro cedo.
  try {
    tls.createSecureContext({ pfx: pfxBuffer, passphrase: pass });
    return new https.Agent({ pfx: pfxBuffer, passphrase: pass, rejectUnauthorized: true });
  } catch (_) {
    // 2) PKCS12 legado (ICP-Brasil / A1 antigo) → o Node/OpenSSL 3 rejeita ("Unsupported
    //    PKCS12 PFX data"). Converte p/ PEM (key+cert) via `openssl -legacy` e usa key/cert.
    const { key, cert } = extractPemFromPfx(pfxBuffer, pass);
    return new https.Agent({ key, cert, rejectUnauthorized: true });
  }
}

function tryGunzipBase64(b64) {
  if (!b64 || typeof b64 !== 'string') return null;
  try {
    const raw = Buffer.from(b64, 'base64');
    try { return zlib.gunzipSync(raw).toString('utf8'); } catch { return raw.toString('utf8'); }
  } catch { return null; }
}

/** Varre a resposta (JSON) e extrai todos os XML de NFS-e/evento (inline ou gzip+base64). */
function extractXmlDocs(payload) {
  const docs = [];
  const walk = (node, depth = 0) => {
    if (depth > 12 || node == null) return;
    if (typeof node === 'string') {
      const t = node.trim();
      if (t.startsWith('<') && (t.includes('NFSe') || t.includes('nfse') || t.includes('evento'))) docs.push(t);
      else if (/^[A-Za-z0-9+/=]{40,}$/.test(t)) {
        const xml = tryGunzipBase64(t);
        if (xml && xml.includes('<')) docs.push(xml);
      }
      return;
    }
    if (Array.isArray(node)) { node.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (/xml|conteudo|documento|nfse|dps|arquivo|gzip/i.test(k) && typeof v === 'string') {
          const xml = v.trim().startsWith('<') ? v : tryGunzipBase64(v);
          if (xml && xml.includes('<')) docs.push(xml);
        }
        walk(v, depth + 1);
      }
    }
  };
  walk(payload);
  return [...new Set(docs)];
}

function pickUltNsu(json) {
  if (!json || typeof json !== 'object') return null;
  let max = null;
  const consider = (v) => {
    const n = Number(v);
    if (Number.isNaN(n)) return;
    if (max == null || n > max) max = n;
  };
  for (const k of ['ultNSU', 'UltimoNSU', 'ultimoNSU', 'maxNSU', 'MaxNSU', 'ultimoNsu']) {
    if (json[k] != null) consider(json[k]);
  }
  const lote = json.LoteDFe || json.loteDFe || json.Documentos || json.documentos;
  if (Array.isArray(lote)) {
    for (const item of lote) consider(item?.NSU ?? item?.nsu ?? item?.Nsu);
  }
  return max;
}

function pathDfe(nsu, cnpj) {
  const n = Number(nsu) || 0;
  const doc = String(cnpj || '').replace(/\D/g, '');
  if (doc.length === 14 || doc.length === 11) return `/DFe/${n}?cnpjConsulta=${doc}`;
  return `/DFe/${n}`;
}

function loteVazio(json, docs, ultNsu, nsuAtual) {
  if (docs.length) return false;
  const lote = json.LoteDFe || json.loteDFe || json.Documentos || json.documentos;
  const qtd = Array.isArray(lote) ? lote.length : lote ? 1 : 0;
  return qtd === 0 && (!ultNsu || ultNsu <= nsuAtual);
}

async function adnGet(agent, base, path) {
  try {
    bloquearRedeExternaNoDemo('NFS-e ADN');
    const res = await fetch(`${base}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json, application/xml, text/xml, */*' },
      agent,
      timeout: 45000,
    });
    const text = await res.text();
    let json = null;
    const t = (text || '').trim();
    if (t.startsWith('{') || t.startsWith('[')) { try { json = JSON.parse(t); } catch { json = null; } }
    return { status: res.status, ok: res.ok, text, json };
  } catch (err) {
    return { status: 0, ok: false, error: err.message };
  }
}

async function adnGetRetry(agent, base, path) {
  let last;
  for (let attempt = 0; attempt <= MAX_429; attempt += 1) {
    if (attempt > 0) await sleep(SLEEP_MS * attempt);
    last = await adnGet(agent, base, path);
    if (last.status !== 429 && last.status !== 0) return last;
  }
  return last;
}

/** Puxa NFS-e do ADN a partir de `desdeNsu` até esvaziar o lote. */
async function sincronizar({ pfxBuffer, senha, desdeNsu = 0, homolog = false, cnpj = '' } = {}) {
  const base = homolog ? HOM_BASE : PROD_BASE;
  const agent = createAgent(pfxBuffer, senha);
  const xmls = [];
  let nsu = Number(desdeNsu) || 0;
  let ultimoNsu = nsu;
  let status = null;
  // `completo` = o ADN sinalizou o fim do lote. Falso quando paramos pelo limite de páginas ou
  // por recusa no meio — nesse caso a consulta NÃO prova ausência de nota (gate do ZERADO).
  let completo = false;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await adnGetRetry(agent, base, pathDfe(nsu, cnpj));
    status = res.status;
    if (res.status === 0) {
      return { xmls: [...new Set(xmls)], ultimoNsu, status: 0, erro: `Falha de conexão/TLS: ${res.error || 'certificado?'}` };
    }
    if (res.status === 403 || res.status === 496) {
      return { xmls: [...new Set(xmls)], ultimoNsu, status: res.status, erro: 'Acesso negado (403). O CNPJ pode não estar habilitado no município para o ADN.' };
    }
    const json = res.json || (res.text && res.text.trim().startsWith('{') ? JSON.parse(res.text) : null);
    if (!json) { completo = true; break; }

    const statusProc = String(json.StatusProcessamento || json.statusProcessamento || '');
    if (/nenhum_documento/i.test(statusProc)) { completo = true; break; }
    if (/rejei/i.test(statusProc) || (res.status >= 400 && res.status !== 404)) {
      if (xmls.length) break;
      return {
        xmls: [],
        ultimoNsu,
        status: res.status,
        erro: `O Portal Nacional recusou a consulta (${statusProc || 'HTTP ' + res.status}). Nada foi marcado como sem faturamento.`,
      };
    }

    const docs = extractXmlDocs(json);
    xmls.push(...docs);
    const ult = pickUltNsu(json);
    if (ult && ult > ultimoNsu) ultimoNsu = ult;

    if (loteVazio(json, docs, ult, nsu)) { completo = true; break; }
    if (!ult || ult <= nsu) { completo = true; break; } // sem avanço de NSU → fim do lote
    nsu = ult;
    await sleep(SLEEP_MS);
  }

  return { xmls: [...new Set(xmls)], ultimoNsu, status, erro: null, completo };
}

module.exports = { sincronizar };
