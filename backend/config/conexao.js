/**
 * Conexões PostgreSQL em três bancos.
 *
 * - DB_CENTRAL    → escritórios e login
 * - DB_REFERENCIA → CNAE, leis e agenda, comuns a todos
 * - plataforma_{slug} → dados do escritório
 */
const { Pool } = require('pg');

const poolsTenant = new Map();

function configBase(database) {
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || process.env.DB_PASSWORD || '',
    database,
    max: Number(process.env.DB_POOL_MAX) || 10,
  };
}

function poolNaoConfigurado(variavel) {
  const erro = () => Promise.reject(
    new Error(`Preencha ${variavel} em backend/.env. Sem esse nome o servidor não abre banco.`)
  );
  return { query: erro, connect: erro, end: async () => {}, on() {} };
}

function poolDaVariavel(variavel, cacheKey) {
  if (!global[cacheKey]) {
    const nome = String(process.env[variavel] || '').trim();
    global[cacheKey] = nome ? new Pool(configBase(nome)) : poolNaoConfigurado(variavel);
  }
  return global[cacheKey];
}

function getCentralPool() {
  return poolDaVariavel('DB_CENTRAL', '__poolCentral');
}

function getReferenciaPool() {
  return poolDaVariavel('DB_REFERENCIA', '__poolReferencia');
}

/**
 * Pool lazy por banco de tenant. O nome vem do cadastro do escritório ou de DEV_TENANT.
 * @param {string} databaseName
 */
function getTenantPool(databaseName) {
  const nome = String(databaseName || '').trim();
  if (!nome) return poolNaoConfigurado('DEV_TENANT');
  if (!poolsTenant.has(nome)) {
    poolsTenant.set(nome, new Pool(configBase(nome)));
  }
  return poolsTenant.get(nome);
}

/** Tenant padrão em dev: DEV_TENANT no .env → plataforma_<slug>. */
function obterPoolTenantPadrao() {
  const slug = String(process.env.DEV_TENANT || '').trim().toLowerCase();
  if (!slug) return poolNaoConfigurado('DEV_TENANT');
  const envKey = `TENANT_DB_${slug.toUpperCase().replace(/-/g, '_')}`;
  const dbName = process.env[envKey] || `plataforma_${slug.replace(/-/g, '_')}`;
  return getTenantPool(dbName);
}

/** Conecta no postgres admin para CREATE DATABASE. */
function getAdminPool() {
  return new Pool(configBase('postgres'));
}

async function criarBancoSeNaoExistir(nomeBanco) {
  const admin = getAdminPool();
  try {
    const r = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [nomeBanco]);
    if (r.rows.length === 0) {
      await admin.query(`CREATE DATABASE ${nomeBanco}`);
      console.log(`   ✅ Banco criado: ${nomeBanco}`);
    } else {
      console.log(`   ℹ️  Banco já existe: ${nomeBanco}`);
    }
  } finally {
    await admin.end();
  }
}

/** Drop + create (use com --recriar). */
async function recriarBanco(nomeBanco) {
  const admin = getAdminPool();
  try {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [nomeBanco]
    ).catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${nomeBanco}`);
    await admin.query(`CREATE DATABASE ${nomeBanco}`);
    console.log(`   🔄 Banco recriado: ${nomeBanco}`);
  } finally {
    await admin.end();
  }
}

async function encerrarPools() {
  const fechar = [];
  const simulados = require.cache[require.resolve('../nucleo/ambiente/compartimento-simulado')];
  if (simulados) fechar.push(simulados.exports.encerrarSimulados());
  if (global.__poolCentral) fechar.push(global.__poolCentral.end());
  if (global.__poolReferencia) fechar.push(global.__poolReferencia.end());
  for (const p of poolsTenant.values()) fechar.push(p.end());
  poolsTenant.clear();
  global.__poolCentral = null;
  global.__poolReferencia = null;
  await Promise.all(fechar);
}

module.exports = {
  getCentralPool,
  getReferenciaPool,
  getTenantPool,
  obterPoolTenantPadrao,
  getAdminPool,
  configBase,
  criarBancoSeNaoExistir,
  recriarBanco,
  encerrarPools,
};
