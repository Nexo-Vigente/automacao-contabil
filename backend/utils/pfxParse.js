/**
 * Extrai metadados de um arquivo .pfx/.p12 (validação de senha e CNPJ).
 * Certificados ICP-Brasil costumam exigir OpenSSL -legacy (não só crypto do Node).
 */
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function extractCnpjFromText(text) {
  const s = String(text || '');

  // e-CNPJ ICP-Brasil: CN=RAZAO SOCIAL:11222333000181
  const cnCnpj = s.match(/CN\s*=\s*[^:\n]+:\s*(\d{14})/i);
  if (cnCnpj) return cnCnpj[1];

  const labeled = s.match(/CNPJ[:\s]*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  if (labeled) return onlyDigits(labeled[1]).slice(0, 14);

  const masked = s.match(/(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})/);
  if (masked) return onlyDigits(masked[1]).slice(0, 14);

  const blocks = s.match(/\d{14}/g);
  if (blocks?.length) return blocks[blocks.length - 1];

  return null;
}

function writePassFile(dir, password) {
  const passFile = path.join(dir, 'pass.txt');
  fs.writeFileSync(passFile, String(password), { mode: 0o600 });
  return passFile;
}

function runOpensslPkcs12(pfxPath, passFile, extraArgs = []) {
  return spawnSync(
    'openssl',
    [
      'pkcs12',
      '-in',
      pfxPath,
      '-clcerts',
      '-nokeys',
      '-passin',
      `file:${passFile}`,
      ...extraArgs,
    ],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  );
}

function opensslExtractCertPem(pfxPath, password) {
  const passFile = writePassFile(path.dirname(pfxPath), password);

  try {
    // ICP-Brasil / A1 antigos: quase sempre precisam de -legacy no OpenSSL 3+
    const attempts = [['-legacy'], []];

    let lastErr = '';
    for (const extra of attempts) {
      const result = runOpensslPkcs12(pfxPath, passFile, extra);
      if (result.status === 0 && result.stdout?.includes('BEGIN CERTIFICATE')) {
        return result.stdout;
      }
      lastErr = (result.stderr || result.stdout || '').trim();
    }

    if (/mac verify failure|invalid password|bad decrypt|password/i.test(lastErr)) {
      throw new Error('Senha do certificado incorreta.');
    }
    throw new Error('Arquivo .pfx inválido ou senha incorreta.');
  } finally {
    try {
      fs.unlinkSync(passFile);
    } catch (_) {}
  }
}

function opensslExtractKeyPem(pfxPath, password) {
  const passFile = writePassFile(path.dirname(pfxPath), password);
  try {
    let lastErr = '';
    for (const extra of [['-legacy'], []]) {
      const result = spawnSync(
        'openssl',
        [
          'pkcs12',
          '-in',
          pfxPath,
          '-nocerts',
          '-nodes',
          '-passin',
          `file:${passFile}`,
          ...extra,
        ],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
      );
      if (result.status === 0 && result.stdout?.includes('BEGIN PRIVATE KEY')) {
        return result.stdout;
      }
      lastErr = (result.stderr || result.stdout || '').trim();
    }
    if (/mac verify failure|invalid password|bad decrypt|password/i.test(lastErr)) {
      throw new Error('Senha do certificado incorreta.');
    }
    throw new Error('Não foi possível extrair a chave privada do certificado.');
  } finally {
    try {
      fs.unlinkSync(passFile);
    } catch (_) {}
  }
}

/** Confirma que a chave privada abre (para uso em mTLS depois). */
function opensslVerifyPrivateKey(pfxPath, password) {
  try {
    opensslExtractKeyPem(pfxPath, password);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {Buffer} pfxBuffer
 * @param {string} password
 */
function parsePfxBuffer(pfxBuffer, password) {
  if (!pfxBuffer?.length) throw new Error('Arquivo do certificado vazio.');
  if (!password) throw new Error('Informe a senha do certificado.');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pfx-parse-'));
  const pfxPath = path.join(tmpDir, 'upload.p12');
  try {
    fs.writeFileSync(pfxPath, pfxBuffer);

    const certPem = opensslExtractCertPem(pfxPath, password);

    if (!opensslVerifyPrivateKey(pfxPath, password)) {
      throw new Error('Não foi possível abrir a chave privada do certificado (senha ou arquivo).');
    }

    const x509 = new crypto.X509Certificate(certPem);
    const cnpj =
      extractCnpjFromText(x509.subject) ||
      extractCnpjFromText(x509.subjectAltName) ||
      extractCnpjFromText(x509.serialNumber);
    const titular =
      x509.subject.match(/CN\s*=\s*([^,/\n]+)/i)?.[1]?.trim() || null;

    return {
      cnpj,
      titular,
      validoDe: new Date(x509.validFrom),
      validoAte: new Date(x509.validTo),
      subject: x509.subject,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Extrai chave + certificado em PEM de um PFX (para mTLS).
 * ICP-Brasil / A1 antigos são PKCS12 legado — o Node/OpenSSL 3 rejeita o pfx cru
 * ("Unsupported PKCS12 PFX data"); os extractores usam `openssl -legacy` no fallback.
 * @param {Buffer} pfxBuffer
 * @param {string} password
 * @returns {{ key: string, cert: string }}
 */
function extractPemFromPfx(pfxBuffer, password) {
  if (!pfxBuffer?.length) throw new Error('Arquivo do certificado vazio.');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pfx-pem-'));
  const pfxPath = path.join(tmpDir, 'c.p12');
  try {
    fs.writeFileSync(pfxPath, pfxBuffer);
    const cert = opensslExtractCertPem(pfxPath, password);
    const key = opensslExtractKeyPem(pfxPath, password);
    return { key, cert };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = {
  parsePfxBuffer,
  opensslExtractCertPem,
  opensslExtractKeyPem,
  extractPemFromPfx,
  onlyDigits,
};
