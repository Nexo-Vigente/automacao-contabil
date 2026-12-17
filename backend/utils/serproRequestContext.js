/**
 * Contexto Serpro por requisição (escritório do usuário logado).
 */
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();

function runWithSerproContext(ctx, fn) {
  return storage.run(ctx, fn);
}

function getStore() {
  return storage.getStore() || null;
}

function getConfigFromContext() {
  return getStore()?.config || null;
}

module.exports = {
  runWithSerproContext,
  getStore,
  getConfigFromContext,
};
