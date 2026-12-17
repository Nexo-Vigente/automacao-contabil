/**
 * Certificado A1 fictício do laboratório de demonstração.
 *
 * DCTFWeb (LP e folha) assina o XML localmente antes do envio. No demo o envio é
 * mock, mas a assinatura continua sendo a real: este PFX autoassinado existe só
 * para isso. Não é ICP-Brasil, não tem validade jurídica e nunca sai do processo
 * (gerado em memória, sem gravar em banco). Só é entregue a tenant `demo`.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const TITULAR = 'CERTIFICADO DEMONSTRACAO - SEM VALIDADE JURIDICA';
let cache = null;

function gerar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-demo-cert-'));
  const senha = crypto.randomBytes(18).toString('hex');
  try {
    const key = path.join(dir, 'key.pem');
    const crt = path.join(dir, 'crt.pem');
    const pfx = path.join(dir, 'cert.p12');
    const opts = { stdio: 'ignore' };
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt,
      '-days', '3650', '-subj', `/CN=${TITULAR}/O=Nexo Automacao Contabil Demonstracao`], opts);
    execFileSync('openssl', ['pkcs12', '-export', '-inkey', key, '-in', crt, '-out', pfx,
      '-passout', `pass:${senha}`, '-name', 'demonstracao'], opts);
    return {
      certPfxBuffer: fs.readFileSync(pfx),
      certPassword: senha,
      certTitular: TITULAR,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** @returns {{ certPfxBuffer: Buffer, certPassword: string, certTitular: string }} */
function certificadoDemo() {
  if (!cache) cache = gerar();
  return cache;
}

module.exports = { certificadoDemo, TITULAR_CERTIFICADO_DEMO: TITULAR };
