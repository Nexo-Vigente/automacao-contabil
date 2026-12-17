/**
 * Assina DPS (enveloped) — Reference URI="#Id" no infDPS.
 */
const { DOMParser } = require('@xmldom/xmldom');
const { SignedXml } = require('xml-crypto');
const { extractSigningMaterial } = require('../../utils/dctfXmlSign');

function minificarXml(xmlUtf8) {
  return String(xmlUtf8)
    .replace(/<\?xml[^?]*\?>/i, '<?xml version="1.0" encoding="UTF-8"?>')
    .replace(/>\s+</g, '><')
    .trim();
}

function findInfDpsId(doc) {
  const nodes = doc.getElementsByTagName('*');
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const name = el.localName || String(el.nodeName || '').replace(/^.*:/, '');
    if (name === 'infDPS') {
      const id = el.getAttribute('Id') || el.getAttribute('id');
      if (id) return id;
    }
  }
  return null;
}

/**
 * @param {string} xmlDps XML DPS sem assinatura
 * @param {Buffer} pfxBuffer
 * @param {string} senha
 * @returns {string} XML assinado
 */
function assinarDps(xmlDps, pfxBuffer, senha) {
  const xmlUtf8 = minificarXml(xmlDps);
  const { privateKeyPem, certPem } = extractSigningMaterial(pfxBuffer, senha);
  const doc = new DOMParser().parseFromString(xmlUtf8, 'text/xml');
  const id = findInfDpsId(doc);
  if (!id) throw new Error('infDPS com atributo Id não encontrado no XML DPS.');

  const sig = new SignedXml({ privateKey: privateKeyPem, publicCert: certPem });
  sig.signatureAlgorithm = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  sig.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
  sig.addReference({
    xpath: "//*[local-name()='infDPS']",
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
    ],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    uri: `#${id}`,
  });

  sig.computeSignature(xmlUtf8, {
    location: { reference: "//*[local-name()='DPS']", action: 'append' },
  });

  return sig.getSignedXml();
}

module.exports = { assinarDps, findInfDpsId, minificarXml };
