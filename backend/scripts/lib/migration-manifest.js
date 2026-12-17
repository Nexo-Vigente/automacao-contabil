/**
 * Manifesto de migrations — ordem e categorização (O2).
 * Fonte única para migration-runner.js e provisioning.js.
 */
const path = require('path');
const fs = require('fs');

const MULTI_DIR = path.join(__dirname, '..', '..', 'migrations', 'multi');

/** Scripts que não rodam em tenant (criação de banco legado). */
const SKIP = new Set(['001_criar_banco.js']);

/** Dados compartilhados — banco de referência (CNAE, agenda, leis, notícias). */
const REFERENCIA_FILES = new Set([
  '003_agenda_ato_declaratorio_e_agenda_mensal.js',
  '004_base_juridica.js',
  '005_cnae_tabelas.js',
  '006_cnae_simples_nacional.js',
  '012_agenda_origem_aba.js',
  '014_create_leis_imobiliarias.js',
  '015_leis_imobiliarias_estudo_cols.js',
  '016_leis_imobiliarias_chat_tables.js',
  '017_leis_imobiliarias_mapa_estudo.js',
  '018_leis_imobiliarias_treinamentos.js',
  '019_leis_imobiliarias_treinamento_rascunhos.js',
  '020_leis_imobiliarias_treinamento_blocos.js',
  '051_noticias.js',
  '052_noticias_estagio.js',
]);

/** Primeiro script do tenant (auth legado local — antes das numeradas). */
const BOOTSTRAP_TENANT = 'create-auth-tables.js';

/** Seeds de um cliente específico ficam fora do bootstrap. A lista está vazia. */
const TENANT_DATA_SEEDS = new Set();

const CENTRAL_MODULES = [
  'central-001.js',
  'central-002.js',
  'central-003.js',
  'central-004-telegram.js',
  'central-005-consultor-limite.js',
  'central-006-consultor-modelo.js',
  'central-007-fix-users-name-text.js',
  'central-008-serpro.js',
  'central-009-escritorio-chaves-ia.js',
  'central-010-escritorio-pacote.js',
  'central-011-serpro-ambiente.js',
  'central-012-serpro-ultimo-teste.js',
  'central-013-telegram-noticias.js',
  'central-014-push-device-tokens.js',
  'central-015-tenant-demo.js',
];

/**
 * Nome destino em migrations/multi/ (prefixo tenant-|referencia-).
 * @param {string} legacyName
 * @param {'tenant'|'referencia'} tipo
 */
function nomeMultiDestino(legacyName, tipo) {
  const base = legacyName.replace(/\.js$/, '');
  const m = base.match(/^(\d+)_(.+)$/);
  if (m) return `${tipo}-${m[1].padStart(3, '0')}-${m[2]}.js`;
  return `${tipo}-000-${base}.js`;
}

function listarArquivosMulti(prefixo) {
  if (!fs.existsSync(MULTI_DIR)) return [];
  return fs
    .readdirSync(MULTI_DIR)
    .filter((f) => f.startsWith(prefixo) && f.endsWith('.js'))
    .sort()
    .map((f) => path.join(MULTI_DIR, f));
}

function listarTenantPaths() {
  const bootstrap = path.join(MULTI_DIR, nomeMultiDestino(BOOTSTRAP_TENANT, 'tenant'));
  const ordered = listarArquivosMulti('tenant-')
    .filter((p) => !TENANT_DATA_SEEDS.has(path.basename(p)));
  if (fs.existsSync(bootstrap)) {
    return [bootstrap, ...ordered.filter((p) => p !== bootstrap)];
  }
  return ordered;
}

function listarReferenciaPaths() {
  return listarArquivosMulti('referencia-');
}

function listarCentralRequires() {
  return CENTRAL_MODULES.map((f) => {
    const p = path.join(MULTI_DIR, f);
    if (!fs.existsSync(p)) throw new Error(`Central migration ausente: ${f}`);
    return require(p);
  });
}

/** Mapa legado → multi (para MIGRATIONS_MAP.md e shims). */
function gerarMapaLegadoParaMulti() {
  const mapa = {};
  for (const f of REFERENCIA_FILES) {
    mapa[f] = `multi/${nomeMultiDestino(f, 'referencia')}`;
  }
  mapa[BOOTSTRAP_TENANT] = `multi/${nomeMultiDestino(BOOTSTRAP_TENANT, 'tenant')}`;
  const legacyDir = path.join(MULTI_DIR, '..');
  const todos = fs
    .readdirSync(legacyDir)
    .filter((f) => f.endsWith('.js') && fs.statSync(path.join(legacyDir, f)).isFile())
    .filter((f) => !SKIP.has(f) && !REFERENCIA_FILES.has(f) && f !== BOOTSTRAP_TENANT);
  for (const f of todos.sort()) {
    mapa[f] = `multi/${nomeMultiDestino(f, 'tenant')}`;
  }
  for (const f of CENTRAL_MODULES) {
    mapa[f] = `multi/${f}`;
  }
  return mapa;
}

module.exports = {
  MULTI_DIR,
  SKIP,
  REFERENCIA_FILES,
  BOOTSTRAP_TENANT,
  TENANT_DATA_SEEDS,
  CENTRAL_MODULES,
  nomeMultiDestino,
  listarTenantPaths,
  listarReferenciaPaths,
  listarCentralRequires,
  gerarMapaLegadoParaMulti,
};
