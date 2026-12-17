/**
 * Entitlements por escritório — coluna `escritorios.modulos` na central.
 * Catálogo completo em `./catalogo.js` (O9-A).
 */
const {
  MODULOS_SEMPRE,
  MODULOS_COMPLETOS,
  MODULOS_DEFAULT_PROVISION,
  MODULOS_PADRAO_CEREBRO,
  IDS_MODULOS,
  LEGACY_IDS,
  resolverModulosParaRotaApi,
} = require('./catalogo');

/** @deprecated Preferir IDS_MODULOS / CATALOGO — mantido para compatibilidade interna. */
const MODULOS_CONHECIDOS = [...IDS_MODULOS, ...LEGACY_IDS.filter((id) => !IDS_MODULOS.includes(id))];

/**
 * Normaliza a lista de módulos do tenant: sempre inclui MODULOS_SEMPRE (Grupo A).
 * @param {{ modulos?: string[]|null }} [tenant]
 * @returns {string[]}
 */
function normalizarModulos(tenant) {
  const raw = tenant?.modulos;
  const doTenant = Array.isArray(raw) && raw.length
    ? raw.map(String).filter(Boolean)
    : ['base'];
  return [...new Set([...MODULOS_SEMPRE, ...doTenant])];
}

/**
 * Verifica se o tenant tem entitlement para um módulo.
 * `base` e módulos do Grupo A (`sempre`) retornam true.
 * IDs legados (`fiscal`) continuam válidos até migração O9-B.
 *
 * @param {{ modulos?: string[]|null }} [tenant]
 * @param {string} [modulo]
 */
function tenantTemModulo(tenant, modulo) {
  if (!modulo || modulo === 'base') return true;
  if (MODULOS_SEMPRE.includes(modulo)) return true;
  const mods = normalizarModulos(tenant);
  if (mods.includes(modulo)) return true;
  if (modulo === 'fiscal') {
    return mods.includes('fiscal')
      || ['simples', 'lucro_presumido', 'mei'].some((m) => mods.includes(m));
  }
  // T-AUD-EMI1: tenants com reforma (cérebro) veem Auditoria Fiscal até backfill do id novo
  if (modulo === 'auditoria_fiscal' && mods.includes('reforma')) return true;
  return false;
}

function middlewareExigirModulo(modulo) {
  return (req, res, next) => {
    if (tenantTemModulo(req.tenant, modulo)) return next();
    return res.status(403).json({
      error: 'Módulo não disponível no plano deste escritório.',
      modulo,
    });
  };
}

/**
 * Exige ao menos um dos módulos listados (OR).
 * @param {...string} modulos
 */
function middlewareExigirAlgumModulo(...modulos) {
  return (req, res, next) => {
    if (modulos.some((m) => tenantTemModulo(req.tenant, m))) return next();
    return res.status(403).json({
      error: 'Módulo não disponível no plano deste escritório.',
      modulos,
    });
  };
}

/**
 * Middleware por prefixo de rota conforme catálogo (O9-C — `/fiscal` e subpaths).
 * @param {string} mountPrefix ex.: `/fiscal`
 */
function middlewareExigirModuloPorRotas(mountPrefix) {
  const base = mountPrefix.startsWith('/') ? mountPrefix : `/${mountPrefix}`;
  return (req, res, next) => {
    const sub = req.path === '/' ? '' : req.path;
    const apiPath = `${base}${sub}`;
    const modulos = resolverModulosParaRotaApi(apiPath);
    if (!modulos || modulos.length === 0) return next();
    if (modulos.some((m) => tenantTemModulo(req.tenant, m))) return next();
    return res.status(403).json({
      error: 'Módulo não disponível no plano deste escritório.',
      modulo: modulos[0],
      modulos,
      rota: apiPath,
    });
  };
}

/** Alias semântico para montagem `/fiscal`. */
const middlewareExigirModuloFiscal = middlewareExigirModuloPorRotas('/fiscal');

/**
 * Resolve lista para gravar em `escritorios.modulos` (provisionamento O9-B).
 * Sem entrada → `MODULOS_DEFAULT_PROVISION` = pacote Cérebro (A+B), não a lista completa.
 * Com CSV/array → MODULOS_SEMPRE ∪ IDs válidos do catálogo.
 * Atalho: `--modulos cerebro` ou `padrao` → MODULOS_PADRAO_CEREBRO.
 * Atalho: `--modulos completos` ou `all` → MODULOS_COMPLETOS (Nexo Automação Contábil / plano full).
 *
 * @param {string|string[]|null|undefined} raw
 * @returns {string[]}
 */
function resolverModulosProvisionamento(raw) {
  if (raw == null || raw === '') {
    return [...MODULOS_DEFAULT_PROVISION];
  }
  const lista = (Array.isArray(raw) ? raw : String(raw).split(','))
    .map((s) => String(s).trim().toLowerCase())
    .filter(Boolean);
  if (lista.length === 0) {
    return [...MODULOS_DEFAULT_PROVISION];
  }
  if (lista.length === 1 && ['cerebro', 'padrao', 'padrao_cerebro'].includes(lista[0])) {
    return [...MODULOS_PADRAO_CEREBRO];
  }
  if (lista.length === 1 && ['completos', 'completo', 'all', 'full'].includes(lista[0])) {
    return [...MODULOS_COMPLETOS];
  }
  const invalidos = lista.filter((id) => !MODULOS_CONHECIDOS.includes(id));
  if (invalidos.length) {
    throw new Error(
      `Módulos desconhecidos: ${invalidos.join(', ')}. `
      + `Válidos: ${IDS_MODULOS.join(', ')} · atalhos: cerebro | completos`
    );
  }
  return [...new Set([...MODULOS_SEMPRE, ...lista])];
}

module.exports = {
  MODULOS_CONHECIDOS,
  MODULOS_SEMPRE,
  MODULOS_PADRAO_CEREBRO,
  MODULOS_COMPLETOS,
  MODULOS_DEFAULT_PROVISION,
  normalizarModulos,
  resolverModulosProvisionamento,
  tenantTemModulo,
  middlewareExigirModulo,
  middlewareExigirAlgumModulo,
  middlewareExigirModuloPorRotas,
  middlewareExigirModuloFiscal,
};
