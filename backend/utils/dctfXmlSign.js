/**
 * Assina XML DCTFWeb (elemento ConteudoDeclaracao) com certificado A1 da empresa.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DOMParser } = require('@xmldom/xmldom');
const { SignedXml } = require('xml-crypto');
const { opensslExtractCertPem, opensslExtractKeyPem } = require('./pfxParse');

function extractSigningMaterial(pfxBuffer, password) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dctf-sign-'));
  const pfxPath = path.join(tmpDir, 'cert.p12');
  try {
    fs.writeFileSync(pfxPath, pfxBuffer);
    return {
      privateKeyPem: opensslExtractKeyPem(pfxPath, password),
      certPem: opensslExtractCertPem(pfxPath, password),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function findConteudoDeclaracaoId(doc) {
  const nodes = doc.getElementsByTagName('*');
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const name = el.localName || String(el.nodeName || '').replace(/^.*:/, '');
    if (name === 'ConteudoDeclaracao') {
      const id = el.getAttribute('id') || el.getAttribute('Id');
      if (id) return id;
    }
  }
  return null;
}

/**
 * @param {string} xmlUtf8 XML ProcDctf retornado pelo CONSXMLDECLARACAO38
 * @returns {string} XML assinado (UTF-8)
 */
function signDctfXml(xmlUtf8, { privateKeyPem, certPem }) {
  if (!xmlUtf8?.trim()) throw new Error('XML DCTF vazio.');
  if (!privateKeyPem || !certPem) throw new Error('Certificado inválido para assinatura.');

  const doc = new DOMParser().parseFromString(xmlUtf8, 'text/xml');
  const conteudoId = findConteudoDeclaracaoId(doc);
  if (!conteudoId) {
    throw new Error('Elemento ConteudoDeclaracao com id não encontrado no XML DCTF.');
  }

  const sig = new SignedXml({ privateKey: privateKeyPem, publicCert: certPem });
  sig.signatureAlgorithm = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  sig.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
  sig.addReference({
    xpath: `//*[@id='${conteudoId}']`,
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
    ],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    uri: `#${conteudoId}`,
  });

  sig.computeSignature(xmlUtf8, {
    location: { reference: "//*[local-name()='ProcDctf']", action: 'append' },
  });

  return sig.getSignedXml();
}

module.exports = {
  extractSigningMaterial,
  signDctfXml,
};
