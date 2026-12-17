/**
 * Middleware: resolve tenant e anexa pools corretos ao request.
 */
const { resolverTenant } = require('../nucleo/tenant/resolver-tenant');
const { runWithTenantContext } = require('../nucleo/tenant/tenant-context');
const {
  getCentralPool,
  getReferenciaPool,
  getTenantPool,
  obterPoolTenantPadrao,
} = require('../config/conexao');
const { poolDoEscritorio } = require('../nucleo/ambiente/compartimento-simulado');

const isProd = process.env.NODE_ENV === 'production';

function anexarPools(req, tenant, tenantPool) {
  req.tenant = tenant;
  req.db = {
    central: getCentralPool(),
    referencia: getReferenciaPool(),
    tenant: tenantPool,
  };
  req.tenantPool = tenantPool;
}

function continuarComContexto(req, next) {
  return runWithTenantContext(
    { tenantPool: req.db.tenant, tenant: req.tenant, db: req.db },
    () => next()
  );
}

async function tenantMiddleware(req, res, next) {
  try {
    const tenant = await resolverTenant(req);

    if (!tenant) {
      if (isProd) {
        return res.status(404).json({
          error: 'Escritório não encontrado ou inativo',
          detalhe: 'Verifique o subdomínio',
        });
      }
      anexarPools(req, null, obterPoolTenantPadrao());
      return continuarComContexto(req, next);
    }

    // Ponto único da chave Simulado/Produção: em Simulado, as tabelas de entregas
    // e respostas do governo vêm do compartimento simulado (fail-closed: 503).
    let tenantPool;
    try {
      tenantPool = await poolDoEscritorio(tenant, getTenantPool(tenant.database_name));
    } catch (err) {
      console.error('❌ Compartimento simulado:', err.causa || err.message);
      return res.status(err.status || 503).json({ error: err.message, code: err.code });
    }
    anexarPools(req, tenant, tenantPool);
    return continuarComContexto(req, next);
  } catch (err) {
    console.error('❌ Erro tenant middleware:', err.message);
    if (isProd) {
      return res.status(500).json({ error: 'Erro ao resolver escritório' });
    }
    anexarPools(req, null, obterPoolTenantPadrao());
    return continuarComContexto(req, next);
  }
}

module.exports = { tenantMiddleware };
