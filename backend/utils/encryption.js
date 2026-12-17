/**
 * Criptografia de dados sensíveis (AES-256-GCM).
 * Se alguém acessar o banco indevidamente, os dados sensíveis vêm criptografados.
 * Chave mestra via segredos.js (ENCRYPTION_KEY no SECRETS_FILE ou .env em dev).
 *
 * Derivação de chave:
 *  - A ENCRYPTION_KEY já é material de ALTA ENTROPIA (32 bytes aleatórios). Para derivar
 *    a subchave por registro, o correto é HKDF (um HMAC ~microssegundos), não PBKDF2.
 *    PBKDF2 com 100k iterações serve para esticar SENHAS fracas — aqui só custava ~11ms/campo
 *    sem ganho de segurança. Novos registros usam HKDF e recebem o prefixo "v2:".
 *  - RETROCOMPATÍVEL: registros antigos (formato de 4 campos, sem prefixo) continuam sendo
 *    lidos com PBKDF2. Basta re-cifrar (salvar de novo / backfill) para virarem "v2" e rápidos.
 */
require('dotenv').config();
const crypto = require('crypto');
const segredos = require('../nucleo/seguranca/segredos');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const SALT_LENGTH = 64;
const KEY_LENGTH = 32;
const PBKDF2_ITER = 100000; // legado (leitura de dados antigos)
const HKDF_DIGEST = 'sha256';
const HKDF_INFO = Buffer.from('ci-plataforma/aes-256-gcm'); // separação de domínio — NÃO alterar
const V2 = 'v2'; // marcador do formato novo (HKDF): "v2:iv:salt:tag:encrypted"

function getEncryptionKey() {
  return segredos.obter('ENCRYPTION_KEY') || null;
}

/** HKDF-SHA256 — rápido; uso correto para derivar de chave-mestra forte. */
function deriveHkdf(key, salt) {
  return Buffer.from(crypto.hkdfSync(HKDF_DIGEST, Buffer.from(String(key)), salt, HKDF_INFO, KEY_LENGTH));
}

/** PBKDF2 — somente para ler registros antigos anteriores ao formato HKDF. */
function derivePbkdf2(key, salt) {
  return crypto.pbkdf2Sync(key, salt, PBKDF2_ITER, KEY_LENGTH, 'sha256');
}

function gcmDecrypt(derived, ivHex, tagHex, encrypted) {
  const decipher = crypto.createDecipheriv(ALGORITHM, derived, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

/**
 * Criptografa texto (AES-256-GCM, chave via HKDF). Retorna "v2:iv:salt:tag:encrypted".
 */
function encrypt(text) {
  if (text === undefined || text === null) return null;
  const str = String(text);
  if (str === '') return null;
  const key = getEncryptionKey();
  if (!key) return str;
  try {
    const iv = crypto.randomBytes(IV_LENGTH);
    const salt = crypto.randomBytes(SALT_LENGTH);
    const derived = deriveHkdf(key, salt);
    const cipher = crypto.createCipheriv(ALGORITHM, derived, iv);
    let encrypted = cipher.update(str, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const tag = cipher.getAuthTag();
    return `${V2}:${iv.toString('hex')}:${salt.toString('hex')}:${tag.toString('hex')}:${encrypted}`;
  } catch (err) {
    console.error('Erro ao criptografar:', err.message);
    throw new Error('Falha ao criptografar dados');
  }
}

/**
 * Descriptografa texto. Lê o formato novo ("v2:", HKDF) e o legado (4 campos, PBKDF2).
 * Se não estiver num formato cifrado conhecido (dados antigos em texto puro), retorna o valor original.
 */
function decrypt(encryptedText) {
  if (encryptedText === undefined || encryptedText === null) return null;
  const str = String(encryptedText).trim();
  if (str === '') return null;
  const key = getEncryptionKey();
  if (!key) return encryptedText;
  const parts = str.split(':');
  try {
    // Formato novo (HKDF): v2:iv:salt:tag:encrypted
    if (parts[0] === V2 && parts.length === 5) {
      const [, ivHex, saltHex, tagHex, encrypted] = parts;
      return gcmDecrypt(deriveHkdf(key, Buffer.from(saltHex, 'hex')), ivHex, tagHex, encrypted);
    }
    // Formato legado (PBKDF2): iv:salt:tag:encrypted
    if (parts.length === 4) {
      const [ivHex, saltHex, tagHex, encrypted] = parts;
      return gcmDecrypt(derivePbkdf2(key, Buffer.from(saltHex, 'hex')), ivHex, tagHex, encrypted);
    }
    // Não é um formato cifrado conhecido → devolve como está (texto puro antigo).
    return encryptedText;
  } catch (err) {
    return encryptedText;
  }
}

/**
 * Gera chave para colocar no SECRETS_FILE: ENCRYPTION_KEY=<retorno>
 */
function generateEncryptionKey() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = {
  encrypt,
  decrypt,
  generateEncryptionKey
};
