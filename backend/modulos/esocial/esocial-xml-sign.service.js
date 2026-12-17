/**
 * Assinatura XML e-Social — enveloped no documento eSocial (Reference URI="" vazio).
 * Manual MOD v1.15 §6.7: assinar todo o Xml, URI vazio, rsa-sha256 + sha256.
 */
const { DOMParser } = require('@xmldom/xmldom');
const { SignedXml } = require('xml-crypto');
const { extractSigningMaterial } = require('../../utils/dctfXmlSign');

// Contador monotônico de processo: garante Id único mesmo quando dois eventos
// são gerados no mesmo segundo (ex.: S-1200 + S-1210 do L1). Sem isso, ambos
// recebiam o mesmo Id e a Receita rejeitava o lote por identificador duplicado.
let _seqEvento = 0;

function gerarIdEvento(tpInsc, nrInsc, seq) {
  const now = new Date();
  const p = (n, len) => String(n).padStart(len, '0');
  const ts = `${now.getFullYear()}${p(now.getMonth() + 1, 2)}${p(now.getDate(), 2)}${p(now.getHours(), 2)}${p(now.getMinutes(), 2)}${p(now.getSeconds(), 2)}`;
  const raiz = String(nrInsc).replace(/\D/g, '').slice(0, 8).padEnd(14, '0');
  const s = (seq != null ? Number(seq) : (_seqEvento += 1)) % 100000;
  return `ID${tpInsc}${raiz}${ts}${p(s, 5)}`.slice(0, 36);
}

/**
 * Remove espaços/quebras de linha ENTRE tags. e-Social recalcula o digest da
 * assinatura canonizando o XML; whitespace de indentação faz o digest divergir
 * → rejeição MS0142 ("Assinatura inválida"). Assinar sempre o XML espremido.
 */
function minificarXml(xmlUtf8) {
  return String(xmlUtf8)
    .replace(/<\?xml[^?]*\?>/i, '<?xml version="1.0" encoding="UTF-8"?>')
    .replace(/>\s+</g, '><')
    .trim();
}

function findEventoId(doc) {
  const nodes = doc.getElementsByTagName('*');
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const name = el.localName || String(el.nodeName || '').replace(/^.*:/, '');
    if (name.startsWith('evt')) {
      const id = el.getAttribute('Id') || el.getAttribute('id');
      if (id) return { element: name, id };
    }
  }
  return null;
}

/**
 * Assina o documento eSocial (enveloped, URI vazio na raiz). Serve para eventos
 * (evt*) e para mensagens de consulta (consultaIdentificadoresEvts), que também
 * exigem ds:Signature mas NÃO têm elemento evt* com Id.
 */
function assinarDocumentoEsocial(xmlEntrada, pfxBuffer, senha) {
  const xmlUtf8 = minificarXml(xmlEntrada);
  const { privateKeyPem, certPem } = extractSigningMaterial(pfxBuffer, senha);
  const sig = new SignedXml({ privateKey: privateKeyPem, publicCert: certPem });
  sig.signatureAlgorithm = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  sig.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
  sig.addReference({
    xpath: "//*[local-name()='eSocial']",
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
    ],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    uri: '',
    isEmptyUri: true,
  });
  sig.computeSignature(xmlUtf8, {
    location: { reference: "//*[local-name()='eSocial']", action: 'append' },
  });
  return sig.getSignedXml();
}

function assinarEventoEsocial(xmlEntrada, pfxBuffer, senha) {
  const xmlUtf8 = minificarXml(xmlEntrada);
  const { privateKeyPem, certPem } = extractSigningMaterial(pfxBuffer, senha);
  const doc = new DOMParser().parseFromString(xmlUtf8, 'text/xml');
  const found = findEventoId(doc);
  if (!found) throw new Error('Elemento evt* com atributo Id não encontrado no XML.');

  const sig = new SignedXml({ privateKey: privateKeyPem, publicCert: certPem });
  sig.signatureAlgorithm = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
  sig.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
  sig.addReference({
    xpath: "//*[local-name()='eSocial']",
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
    ],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    uri: '',
    isEmptyUri: true,
  });

  sig.computeSignature(xmlUtf8, {
    location: { reference: "//*[local-name()='eSocial']", action: 'append' },
  });

  return sig.getSignedXml();
}

module.exports = {
  gerarIdEvento,
  assinarEventoEsocial,
  assinarDocumentoEsocial,
  findEventoId,
};
