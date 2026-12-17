/**
 * Cliente SEFIN Nacional NFS-e (emissão) — mTLS com certificado A1.
 * Homologação: sefin.producaorestrita.nfse.gov.br
 * Produção: sefin.nfse.gov.br
 */
const https = require('https');
const tls = require('tls');
const zlib = require('zlib');
const fetch = require('node-fetch');
const { bloquearRedeExternaNoDemo } = require('../../nucleo/tenant/demo-guard');
const { bloquearEnvioRealEmSimulacao } = require('../../nucleo/ambiente/simulacao');
const { extractPemFromPfx } = require('../../utils/pfxParse');

const PROD_BASE = 'https://sefin.nfse.gov.br/SefinNacional';
const HOM_BASE = 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional';

function createAgent(pfxBuffer, senha) {
  const pass = senha || '';
  try {
    tls.createSecureContext({ pfx: pfxBuffer, passphrase: pass });
    return new https.Agent({ pfx: pfxBuffer, passphrase: pass, rejectUnauthorized: true });
  } catch (_) {
    const { key, cert } = extractPemFromPfx(pfxBuffer, pass);
    return new https.Agent({ key, cert, rejectUnauthorized: true });
  }
}

function baseUrl(tpAmb) {
  const forceHom = process.env.NFSE_SEFIN_HOM === 'true';
  const forceProd = process.env.NFSE_SEFIN_HOM === 'false';
  if (forceHom) return HOM_BASE;
  if (forceProd) return PROD_BASE;
  return String(tpAmb) === '1' ? PROD_BASE : HOM_BASE;
}

function gzipB64(xmlUtf8) {
  return zlib.gzipSync(Buffer.from(String(xmlUtf8), 'utf8')).toString('base64');
}

function tryGunzipBase64(b64) {
  if (!b64 || typeof b64 !== 'string') return null;
  try {
    const raw = Buffer.from(b64, 'base64');
    try {
      return zlib.gunzipSync(raw).toString('utf8');
    } catch {
      return raw.toString('utf8');
    }
  } catch {
    return null;
  }
}

/**
 * POST /nfse — geração síncrona.
 * @returns {{ ok, httpStatus, chaveAcesso, nfseXml, mensagens, body, ambiente }}
 */
async function emitirNfseSefin({ pfxBuffer, senha, dpsXmlAssinado, tpAmb }) {
  const base = baseUrl(tpAmb);
  const agent = createAgent(pfxBuffer, senha);
  const body = { dpsXmlGZipB64: gzipB64(dpsXmlAssinado) };
  const url = `${base}/nfse`;

  let res;
  try {
    bloquearRedeExternaNoDemo('NFS-e SEFIN');
    bloquearEnvioRealEmSimulacao('NFS-e SEFIN emissão');
    res = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      agent,
      timeout: 60000,
    });
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      chaveAcesso: null,
      nfseXml: null,
      mensagens: [err.message || 'Falha de rede/TLS ao SEFIN'],
      body: null,
      ambiente: base.includes('producaorestrita') ? 'homologacao' : 'producao',
      url,
    };
  }

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 2000) };
  }

  const chave =
    json?.chaveAcesso ||
    json?.chave ||
    json?.ChaveAcesso ||
    null;
  const b64 =
    json?.nfseXmlGZipB64 ||
    json?.nfseXmlGzipB64 ||
    json?.xmlGZipB64 ||
    null;
  const nfseXml = b64 ? tryGunzipBase64(b64) : null;

  const msgs = [];
  if (Array.isArray(json?.erros)) {
    json.erros.forEach((e) => {
      const cod = e.Codigo || e.codigo;
      const desc = e.Descricao || e.descricao || e.mensagem || e.Message;
      const comp = e.Complemento || e.complemento;
      msgs.push([cod, desc, comp].filter(Boolean).join(' — '));
    });
  }
  if (Array.isArray(json?.mensagens)) {
    json.mensagens.forEach((m) => msgs.push(m.texto || m.mensagem || m.codigo || String(m)));
  }
  if (json?.mensagem) msgs.push(String(json.mensagem));
  if (json?.error) msgs.push(String(json.error));
  if (json?.raw && !msgs.length) msgs.push(String(json.raw).slice(0, 500));

  const ok = res.status === 201 || (res.ok && !!chave && !!nfseXml);

  return {
    ok,
    httpStatus: res.status,
    chaveAcesso: chave,
    nfseXml,
    mensagens: msgs,
    body: json,
    ambiente: base.includes('producaorestrita') ? 'homologacao' : 'producao',
    url,
  };
}

async function consultarConvenio({ pfxBuffer, senha, codigoIbge, tpAmb }) {
  const base = baseUrl(tpAmb);
  const agent = createAgent(pfxBuffer, senha);
  const url = `${base}/parametros_municipais/${onlyDigits(codigoIbge)}/convenio`;
  try {
    bloquearRedeExternaNoDemo('NFS-e SEFIN');
    const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' }, agent, timeout: 30000 });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
    return { httpStatus: res.status, ok: res.ok, body, url };
  } catch (err) {
    return { httpStatus: 0, ok: false, body: null, error: err.message, url };
  }
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

module.exports = {
  emitirNfseSefin,
  consultarConvenio,
  gzipB64,
  tryGunzipBase64,
  baseUrl,
  HOM_BASE,
  PROD_BASE,
  createAgent,
};
