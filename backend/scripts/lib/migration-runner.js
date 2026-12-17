/**
 * Runner único de migrations multi-tenant (O2).
 * Ordem: central → referência → tenant.
 */
const path = require('path');
const { execFileSync } = require('child_process');
const {
  listarTenantPaths,
  listarReferenciaPaths,
  listarCentralRequires,
} = require('./migration-manifest');

const BACKEND_ROOT = path.join(__dirname, '..', '..');

/**
 * Executa migration legada (script standalone node).
 * @param {string} scriptPath — caminho absoluto
 * @param {NodeJS.ProcessEnv} env
 */
function rodarScriptMigracao(scriptPath, env = process.env) {
  execFileSync(process.execPath, [scriptPath], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
    cwd: BACKEND_ROOT,
  });
}

/**
 * Aplica módulos centrais (central-001 … central-010).
 * @param {import('pg').Pool} poolCentral
 * @param {{ apenasExtras?: boolean }} [opts]
 */
async function aplicarMigracoesCentral(poolCentral, opts = {}) {
  const mods = listarCentralRequires();
  const lista = opts.apenasExtras ? mods.slice(1) : mods;
  for (const mod of lista) {
    try {
      await mod.aplicar(poolCentral);
    } catch (e) {
      if (!opts.apenasExtras) throw e;
    }
  }
}

/**
 * Aplica migrations do banco referência (CNAE, agenda, leis, notícias).
 * @param {string} dbReferencia
 * @param {{ recriar?: boolean }} [opts]
 */
async function aplicarMigracoesReferencia(dbReferencia, opts = {}) {
  const { criarBancoSeNaoExistir, recriarBanco, encerrarPools } = require('../../config/conexao');
  await (opts.recriar ? recriarBanco : criarBancoSeNaoExistir)(dbReferencia);
  await encerrarPools();

  const scripts = listarReferenciaPaths();
  const env = {
    DB_NAME: dbReferencia,
    DB_REFERENCIA: dbReferencia,
  };
  for (const scriptPath of scripts) {
    const nome = path.basename(scriptPath);
    process.stdout.write(`      → referencia ${nome} ... `);
    try {
      rodarScriptMigracao(scriptPath, env);
      console.log('ok');
    } catch (e) {
      console.log('FALHOU');
      const err = (e.stderr && e.stderr.toString()) || e.message;
      throw new Error(`Migration referência ${nome} falhou:\n${err}`);
    }
  }
}

/**
 * Aplica migrations tenant (bootstrap + tenant-*).
 * @param {string} slug
 * @param {string} dbTenant
 */
async function aplicarMigracoesTenant(slug, dbTenant) {
  const scripts = listarTenantPaths();
  if (scripts.length === 0) {
    throw new Error('Nenhuma migration tenant encontrada em migrations/multi/tenant-*');
  }
  const env = {
    DEV_TENANT: slug,
    [`TENANT_DB_${slug.toUpperCase()}`]: dbTenant,
    DB_NAME: dbTenant,
  };
  for (const scriptPath of scripts) {
    const nome = path.basename(scriptPath);
    process.stdout.write(`      → tenant ${nome} ... `);
    try {
      rodarScriptMigracao(scriptPath, env);
      console.log('ok');
    } catch (e) {
      console.log('FALHOU');
      const err = (e.stderr && e.stderr.toString()) || e.message;
      throw new Error(`Migration tenant ${nome} falhou:\n${err}`);
    }
  }
}

module.exports = {
  rodarScriptMigracao,
  aplicarMigracoesCentral,
  aplicarMigracoesReferencia,
  aplicarMigracoesTenant,
  listarTenantPaths,
  listarReferenciaPaths,
};
