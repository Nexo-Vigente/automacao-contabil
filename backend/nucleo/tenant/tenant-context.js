/**
 * Contexto de tenant por requisição (AsyncLocalStorage).
 * O `pool` global em config/database.js usa o tenant ativo da request quando disponível.
 */
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();

function runWithTenantContext(ctx, fn) {
  return storage.run(ctx, fn);
}

function getTenantContext() {
  return storage.getStore() || null;
}

function getActiveTenantPool() {
  return storage.getStore()?.tenantPool || null;
}

module.exports = {
  runWithTenantContext,
  getTenantContext,
  getActiveTenantPool,
};
