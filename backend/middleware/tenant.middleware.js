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
    // O resolver compartilha o objeto em cache. Uma troca não pode alterar requisições já iniciadas.
    const resolvido = await resolverTenant(req);
    const tenant = resolvido ? { ...resolvido } : null;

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
    // Uma aba aberta antes da troca não pode escrever no ambiente novo.
    const esperado = req.headers['x-ci-ambiente'];
    if (esperado && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
        && esperado !== require('../nucleo/serpro/resolver-serpro-config').resolveAmbienteTenant(tenant)) {
      return res.status(409).json({ error: 'O ambiente mudou. Recarregue a página antes de continuar.' });
    }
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
