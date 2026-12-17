/**
 * Agente mTLS a partir de PFX ICP-Brasil (OpenSSL — Node nativo não lê PKCS12 legacy).
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const tls = require('tls');
const { extractSigningMaterial } = require('./dctfXmlSign');

const SECTIGO_CA_FILES = [
  path.join(__dirname, '../data/esocial/certs/SectigoRootR4.pem'),
  path.join(__dirname, '../data/esocial/certs/SectigoCAVR36.pem'),
];

function esocialCaBundle() {
  const dir = path.join(__dirname, '../data/esocial/certs');
  const files = [];
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.pem')) files.push(path.join(dir, name));
    }
  }
  for (const file of SECTIGO_CA_FILES) {
    if (fs.existsSync(file)) files.push(file);
  }
  const seen = new Set();
  const bundle = [];
  for (const file of files) {
    if (seen.has(file)) continue;
    seen.add(file);
    bundle.push(fs.readFileSync(file, 'utf8'));
  }
  return bundle;
}

function createMtlsAgentFromPfx(pfxBuffer, senha) {
  const { privateKeyPem, certPem } = extractSigningMaterial(pfxBuffer, senha);
  const caExtra = esocialCaBundle();
  const ca = caExtra.length
    ? [...tls.rootCertificates, ...caExtra]
    : undefined;
  return new https.Agent({
    cert: certPem,
    key: privateKeyPem,
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
  });
}

/** Teste rápido de handshake mTLS (falha antes do envio real se cert não conectar). */
function testMtlsHandshake(agent, hostname = 'webservices.esocial.gov.br', timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname,
        port: 443,
        path: '/',
        method: 'GET',
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve({ ok: true, statusCode: res.statusCode });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Timeout ao testar conexão mTLS com ${hostname}.`));
    });
    req.on('error', reject);
    req.end();
  });
}

module.exports = { createMtlsAgentFromPfx, testMtlsHandshake };
