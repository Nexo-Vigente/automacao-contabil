/**
 * Login mobile: resolve o escritório pelo e-mail quando o OAuth comprova um
 * Client ID mobile. Web continua usando Host; flags são só para localhost.
 */
const { getCentralPool, getReferenciaPool, getTenantPool } = require('../../config/conexao');
const { sanitizeEmail } = require('../../utils/sanitize');
const { EmailNaoAutorizadoError, normalizarEmailLista } = require('./email-autorizado');

class MultiplosEscritoriosError extends Error {
  constructor(email, escritorios) {
    super('Este e-mail está autorizado em mais de um escritório. Escolha qual acessar.');
    this.name = 'MultiplosEscritoriosError';
    this.code = 'MULTIPLOS_ESCRITORIOS';
    this.email = email;
    this.escritorios = escritorios;
  }
}

function requisicaoLocal(req) {
  return process.env.NODE_ENV !== 'production'
    && /^(localhost|127\.0\.0\.1)$/.test(String(req.hostname || '').toLowerCase());
}

function isLoginAppMobile(req, identidadeVerificada = null) {
  if (identidadeVerificada?.authPlatform === 'mobile') return true;
  if (!requisicaoLocal(req)) return false;
  const ua = String(req.headers['user-agent'] || '');
  if (ua.startsWith('CIAutomacaoContabil')) return true;
  if (req.body?.resolveTenantByEmail === true) return true;
  const flag = String(req.headers['x-resolve-tenant'] || '').toLowerCase();
  return flag === 'email' || flag === '1' || flag === 'true';
}

/**
 * Lista escritorios ativos onde o e-mail está em emails_autorizados.
 * @returns {Promise<object[]>}
 */
async function listarEscritoriosPorEmail(email) {
  const limpo = sanitizeEmail(email).toLowerCase();
  if (!limpo) return [];

  const pool = getCentralPool();
  const result = await pool.query(
    `SELECT id, slug, nome, database_name, subdominio, status, modulos, pacote, tema, emails_autorizados, max_companies,
            consultor_limite_usd, consultor_modelo, serpro_ativo, serpro_trial, serpro_ambiente,
            anthropic_api_key, openai_api_key
     FROM escritorios
     WHERE status = 'ativo'
       AND EXISTS (
         SELECT 1
         FROM unnest(COALESCE(emails_autorizados, '{}'::text[])) AS e(addr)
         WHERE lower(trim(e.addr)) = $1
       )
     ORDER BY nome ASC, slug ASC`,
    [limpo]
  );
  return result.rows || [];
}

function anexarTenantNoRequest(req, tenant) {
  if (!tenant?.database_name) {
    throw new Error('Escritório sem database_name');
  }
  req.tenant = tenant;
  req.db = {
    central: getCentralPool(),
    referencia: getReferenciaPool(),
    tenant: getTenantPool(tenant.database_name),
  };
  req.tenantPool = req.db.tenant;
}

/**
 * Define req.tenant para o login.
 * - App: pelo e-mail (opcional body.tenantSlug se houver vários).
 * - Web: exige req.tenant do middleware + e-mail na whitelist.
 *
 * @returns {Promise<object>} tenant
 */
async function resolverTenantParaLogin(req, email, identidadeVerificada = null) {
  const limpo = sanitizeEmail(email).toLowerCase();

  if (!isLoginAppMobile(req, identidadeVerificada)) {
    if (!req.tenant) {
      const err = new Error('Escritório não encontrado');
      err.code = 'TENANT_AUSENTE';
      throw err;
    }
    const { exigirEmailAutorizado } = require('./email-autorizado');
    exigirEmailAutorizado(req.tenant, limpo);
    return req.tenant;
  }

  const candidatos = await listarEscritoriosPorEmail(limpo);
  if (candidatos.length === 0) {
    throw new EmailNaoAutorizadoError(limpo);
  }

  const preferido = String(req.body?.tenantSlug || req.headers['x-tenant-choice'] || '')
    .toLowerCase()
    .trim();

  if (candidatos.length === 1) {
    anexarTenantNoRequest(req, candidatos[0]);
    return candidatos[0];
  }

  if (preferido) {
    const escolhido = candidatos.find((c) => c.slug === preferido);
    if (escolhido) {
      anexarTenantNoRequest(req, escolhido);
      return escolhido;
    }
  }

  throw new MultiplosEscritoriosError(
    limpo,
    candidatos.map((c) => ({ slug: c.slug, nome: c.nome }))
  );
}

function resumoTenant(tenant) {
  if (!tenant) return null;
  return { slug: tenant.slug, nome: tenant.nome };
}

module.exports = {
  MultiplosEscritoriosError,
  isLoginAppMobile,
  listarEscritoriosPorEmail,
  anexarTenantNoRequest,
  resolverTenantParaLogin,
  resumoTenant,
  normalizarEmailLista,
};
