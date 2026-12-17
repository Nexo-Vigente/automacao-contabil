/**
 * Resolve pool do tenant: request (dbPool) ou fallback dev (migrations/scripts).
 */
const { pool } = require('../config/database');

function resolveDb(opts = {}) {
  return opts.dbPool || pool;
}

function tenantDbFromReq(req) {
  return { dbPool: req.db?.tenant };
}

module.exports = { resolveDb, tenantDbFromReq };
