/**
 * Provedor de segredos — UM lugar pra pedir chave/segredo, em vez de ler process.env solto.
 *
 * O quê: centraliza o acesso a segredos (chave da Anthropic, JWT, cifragem, etc.). Hoje lê do
 *        ambiente e, opcionalmente, de um ARQUIVO PROTEGIDO fora do repositório (SECRETS_FILE).
 * Por quê: chaves mestras fora do .env — invasor com código + dump PG não lê nada útil sem o arquivo.
 * Como usar: const segredos = require('.../segredos'); segredos.chaveAnthropic(slug).
 *
 * SECRETS_FILE (opcional): caminho de um JSON fora do repo, chmod 600.
 * Ex.: { "ENCRYPTION_KEY": "...", "JWT_SECRET": "...", "OPENAI_API_KEY": "sk-..." }
 *
 * Ordem de leitura em obter(): 1º process.env  2º SECRETS_FILE  3º padrao.
 * Dev sem SECRETS_FILE: fallback .env com warn único (migre com npm run seguranca:importar-env).
 */

const fs = require('fs');

/** Chaves consideradas sensíveis — disparam aviso se só .env (sem SECRETS_FILE). */
const CHAVES_SENSIVEIS = new Set([
  'ENCRYPTION_KEY',
  'JWT_SECRET',
  'DEMO_COOKIE_SECRET',
  'APP_SECRET',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_CLIENT_SECRET',
  'CNPJA_API_KEY',
]);

let _arquivo;
let _avisouSemSecretsFile = false;

/** Chaves IA por slug carregadas do banco central (resolver-tenant). */
const _dbChaves = new Map();

function registrarChavesDb(slug, chaves = {}) {
  if (!slug) return;
  _dbChaves.set(String(slug).toLowerCase(), {
    anthropic: chaves.anthropic || null,
    openai: chaves.openai || null,
  });
}

function chavesDb(slug) {
  return slug ? _dbChaves.get(String(slug).toLowerCase()) : null;
}

function arquivo() {
  if (_arquivo !== undefined) return _arquivo;
  const p = process.env.SECRETS_FILE;
  try {
    _arquivo = p && fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
  } catch {
    _arquivo = {};
  }
  return _arquivo;
}

/** Aviso único: segredos só no .env — migrar para SECRETS_FILE. */
function avisarSeSomenteEnv(nome) {
  if (_avisouSemSecretsFile || process.env.SECRETS_FILE) return;
  if (!CHAVES_SENSIVEIS.has(nome)) return;
  const valor = process.env[nome];
  if (valor == null || valor === '') return;
  _avisouSemSecretsFile = true;
  console.warn(
    '[SEGREDOS] SECRETS_FILE não definido — lendo segredos sensíveis do .env. '
    + 'Migre com: npm run seguranca:importar-env'
  );
}

/**
 * Lê um segredo ou config por nome: 1º variável de ambiente, 2º arquivo protegido, senão `padrao`.
 * @param {string} nome - Nome da chave (ex.: ENCRYPTION_KEY, OPENAI_MODEL)
 * @param {string|null} [padrao] - Valor se ausente em env e arquivo
 * @returns {string|null}
 */
function obter(nome, padrao = null) {
  const env = process.env[nome];
  if (env != null && env !== '') {
    avisarSeSomenteEnv(nome);
    return env;
  }
  const a = arquivo();
  const doArquivo = a[nome];
  if (doArquivo != null && doArquivo !== '') return String(doArquivo);
  return padrao;
}

/** Sufixo de env por tenant: "escritorio-exemplo" → "ESCRITORIOEXEMPLO". */
function sufixoTenant(slug) {
  return String(slug || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');
}

/**
 * Chave da Anthropic a usar. Se o escritório tiver chave própria usa a dele; senão global.
 * Cliente próprio: ANTHROPIC_KEY__<SLUG> no env ou SECRETS_FILE.
 */
function chaveAnthropic(slug) {
  const db = chavesDb(slug);
  if (db?.anthropic) return db.anthropic;
  const doTenant = slug ? obter(`ANTHROPIC_KEY__${sufixoTenant(slug)}`) : null;
  return doTenant || obter('ANTHROPIC_API_KEY');
}

/** True se o escritório está usando a PRÓPRIA chave Anthropic (banco ou env por slug). */
function temChavePropria(slug) {
  const db = chavesDb(slug);
  if (db?.anthropic) return true;
  return !!(slug && obter(`ANTHROPIC_KEY__${sufixoTenant(slug)}`));
}

/** Chave OpenAI — banco central, env por slug ou global. */
function chaveOpenai(slug) {
  const db = chavesDb(slug);
  if (db?.openai) return db.openai;
  const doTenant = slug ? obter(`OPENAI_KEY__${sufixoTenant(slug)}`) : null;
  return doTenant || obter('OPENAI_API_KEY');
}

function temChaveOpenaiPropria(slug) {
  const db = chavesDb(slug);
  if (db?.openai) return true;
  return !!(slug && obter(`OPENAI_KEY__${sufixoTenant(slug)}`));
}

/** Chave correta conforme o modelo escolhido no Consultor. */
function chaveParaModelo(slug, modeloId) {
  const modelos = require('../ia/modelos-consultor');
  const m = modelos.validar(modeloId);
  if (m.provedor === 'openai') return chaveOpenai(slug);
  return chaveAnthropic(slug);
}

function temChavePropriaQualquer(slug) {
  return temChavePropria(slug) || temChaveOpenaiPropria(slug);
}

/** Lista de Google Client IDs aceitos no OAuth (Web + Android + iOS). */
function googleClientIds() {
  return [
    obter('GOOGLE_CLIENT_ID'),
    obter('GOOGLE_CLIENT_ID_ANDROID'),
    obter('GOOGLE_CLIENT_ID_ANDROID_PROD'),
    obter('GOOGLE_CLIENT_ID_ANDROID_PLAY'),
    obter('GOOGLE_CLIENT_ID_IOS'),
  ].filter(Boolean);
}

/** Invalida cache do arquivo (após importar ou revogar). */
function limparCache() {
  _arquivo = undefined;
  _avisouSemSecretsFile = false;
}

module.exports = {
  obter,
  chaveAnthropic,
  chaveOpenai,
  chaveParaModelo,
  temChavePropria,
  temChaveOpenaiPropria,
  temChavePropriaQualquer,
  sufixoTenant,
  registrarChavesDb,
  chavesDb,
  googleClientIds,
  limparCache,
  CHAVES_SENSIVEIS,
};
