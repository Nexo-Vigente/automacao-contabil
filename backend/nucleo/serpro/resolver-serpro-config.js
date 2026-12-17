/**
 * Resolve config Serpro por tenant — sem vazar .env global entre escritórios.
 */
const { getConfigFromEnv, resolveAmbiente, GATEWAY_URLS } = require('../../modulos/serpro/fiscal/serpro-config');

/**
 * Monta chave estável para cache de token OAuth (1 por escritório).
 * @param {{ id?: number, slug?: string }} tenant
 */
function tenantCacheKey(tenant) {
  if (tenant?.id) return `escritorio_${tenant.id}`;
  if (tenant?.slug) return `slug_${tenant.slug}`;
  return 'legacy_dev';
}

/**
 * Ambiente efetivo do escritório (UI) com fallback no .env.
 * @param {object|null} tenant
 * @returns {'mock'|'trial'|'producao'}
 */
function resolveAmbienteTenant(tenant) {
  // Laboratório de demonstração: o mock é imposto pelo tipo do tenant (central),
  // nunca pela coluna editável. Demo não pode virar trial nem produção.
  if (tenant?.ambiente_tipo === 'demo') return 'mock';
  const doTenant = String(tenant?.serpro_ambiente || '').trim().toLowerCase();
  if (doTenant === 'mock' || doTenant === 'trial' || doTenant === 'producao') {
    return doTenant;
  }
  return resolveAmbiente();
}

/**
 * Fiscal pago bloqueado em mock. Trial/produção autenticam de verdade.
 * @param {object|null} tenant
 */
function serproSomenteCache(tenant) {
  if (process.env.SERPRO_CACHE_ONLY === 'true') return true;
  const ambiente = resolveAmbienteTenant(tenant);
  if (ambiente === 'mock') return true;
  // Compat: flags antigas ainda travam se alguém não migrou a coluna
  if (tenant?.id && tenant.serpro_ambiente == null) {
    if (tenant.serpro_trial !== false) return true;
    if (tenant.serpro_ativo === false) return true;
  }
  return false;
}

function gatewayParaAmbiente(ambiente) {
  if (ambiente === 'producao') {
    return ((process.env.SERPRO_GATEWAY_URL || '').trim() || GATEWAY_URLS.producao).replace(/\/$/, '');
  }
  return GATEWAY_URLS.trial.replace(/\/$/, '');
}

/**
 * Config vazia quando multi-tenant sem cadastro — NUNCA cai no .env global.
 * @param {object|null} tenant
 */
function buildConfigVazia(tenant) {
  const tenantKey = tenantCacheKey(tenant);
  const ambiente = resolveAmbienteTenant(tenant);
  return {
    source: 'tenant-unconfigured',
    ambiente,
    tenantKey,
    escritorioCentralId: tenant?.id || null,
    mock: ambiente === 'mock',
    ready: false,
    consumerKey: '',
    consumerSecret: '',
    certPath: null,
    certPfxBuffer: null,
    certPassword: '',
    cnpjContratante: '',
    authUrl: (process.env.SERPRO_AUTH_URL || '').trim() || 'https://autenticacao.sapi.serpro.gov.br/authenticate',
    gatewayUrl: gatewayParaAmbiente(ambiente),
    certExists: false,
    cacheOnly: serproSomenteCache(tenant),
  };
}

/**
 * @param {object|null} row
 * @param {object|null} tenant
 * @param {Function} buildFromRow
 */
function resolveFromRow(row, tenant, buildFromRow) {
  const cfg = buildFromRow(row);
  const ambiente = resolveAmbienteTenant(tenant);
  cfg.tenantKey = tenantCacheKey(tenant);
  cfg.escritorioCentralId = tenant?.id || row.escritorio_central_id || null;
  cfg.ambiente = ambiente;
  cfg.mock = ambiente === 'mock';
  cfg.gatewayUrl = gatewayParaAmbiente(ambiente);
  cfg.cacheOnly = serproSomenteCache(tenant);
  // ready = cadastro completo — NÃO zerar por cacheOnly (senão UI mente "incompleto")
  const completo = !!(
    cfg.consumerKey &&
    cfg.consumerSecret &&
    cfg.certPfxBuffer &&
    cfg.certPassword &&
    String(cfg.cnpjContratante || '').length === 14
  );
  cfg.ready = completo;
  return cfg;
}

/**
 * Prioridade: banco tenant > .env (só dev sem tenant).
 * @param {{ userId?: number, tenant?: object|null, getRow: Function, buildFromRow: Function }} opts
 */
/**
 * Laboratório de demonstração: o mock dispensa credenciais, então a integração
 * fica pronta para os fluxos reais rodarem com respostas fictícias. Restrito ao
 * tenant `ambiente_tipo=demo`; operacional em mock continua `ready` só com
 * cadastro completo (não pode gerar dado fictício em carteira real).
 */
function aplicarProntidaoDemo(cfg, tenant) {
  if (tenant?.ambiente_tipo !== 'demo') return cfg;
  // Assinatura local de XML (DCTFWeb) usa certificado fictício autoassinado.
  const { certificadoDemo } = require('../tenant/demo-certificado');
  const cert = certificadoDemo();
  return {
    ...cfg,
    ambiente: 'mock',
    mock: true,
    ready: true,
    demonstracao: true,
    certPfxBuffer: cert.certPfxBuffer,
    certPassword: cert.certPassword,
    certTitular: cert.certTitular,
    certExists: true,
  };
}

/**
 * Simulado sem certificado do escritório: a assinatura local do XML (DCTFWeb)
 * usa o certificado fictício de demonstração, para o fluxo completo rodar.
 * Só preenche o material de assinatura — `ready`/`certExists` não mudam, então
 * a tela continua avisando que a conexão real não está cadastrada. Nunca vale
 * fora do mock: em testes/produção o certificado do escritório é obrigatório.
 */
function aplicarCertificadoSimulado(cfg) {
  if (!cfg?.mock || cfg.certPfxBuffer) return cfg;
  const { certificadoDemo } = require('../tenant/demo-certificado');
  const cert = certificadoDemo();
  return {
    ...cfg,
    certPfxBuffer: cert.certPfxBuffer,
    certPassword: cert.certPassword,
    certSimulado: true,
  };
}

async function resolverSerproConfig(opts) {
  const { userId, tenant, getRow, buildFromRow } = opts;
  const row = await getRow({ userId, tenant });

  if (row) {
    return aplicarCertificadoSimulado(aplicarProntidaoDemo(resolveFromRow(row, tenant, buildFromRow), tenant));
  }

  // Multi-tenant sem linha em escritorio_responsavel: NUNCA herdar .env global
  // (antes: env-sandbox em mock/trial fazia o header mostrar outro contratante).
  if (tenant?.id) {
    return aplicarCertificadoSimulado(aplicarProntidaoDemo(buildConfigVazia(tenant), tenant));
  }

  return getConfigFromEnv();
}

module.exports = {
  tenantCacheKey,
  serproSomenteCache,
  resolveAmbienteTenant,
  gatewayParaAmbiente,
  buildConfigVazia,
  resolverSerproConfig,
};
