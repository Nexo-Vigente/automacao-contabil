/**
 * Compatibilidade: o código antigo importa `{ pool }` daqui.
 * Numa requisição, o pool aponta para o banco do escritório.
 * Fora de requisição, usa DEV_TENANT.
 *
 * - `pool`           → escritório ativo
 * - `poolReferencia` → CNAE, leis, agenda e notícias
 * - `poolCentral`    → escritórios, usuários e sessões
 *
 * Código novo: preferir `req.db.{central|referencia|tenant}` explicitamente.
 */
const {
  getCentralPool,
  getReferenciaPool,
  getTenantPool,
  obterPoolTenantPadrao,
} = require('./conexao');
const { getActiveTenantPool } = require('../nucleo/tenant/tenant-context');

function obterPoolAtivo() {
  return getActiveTenantPool() || obterPoolTenantPadrao();
}

/** Proxy: redireciona pool.query/connect ao tenant da request quando existir. */
const pool = new Proxy({}, {
  get(_target, prop) {
    const p = obterPoolAtivo();
    if (prop === 'connect') {
      return (...args) => p.connect(...args);
    }
    const val = p[prop];
    return typeof val === 'function' ? val.bind(p) : val;
  },
});

const poolReferencia = getReferenciaPool();
const poolCentral = getCentralPool();

module.exports = {
  pool,
  poolReferencia,
  poolCentral,
  getCentralPool,
  getReferenciaPool,
  getTenantPool,
  obterPoolTenantPadrao,
  obterPoolAtivo,
};
