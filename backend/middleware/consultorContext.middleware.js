/**
 * Contexto do Consultor. Usa o escritório da requisição quando ele existe.
 */
const { pool } = require('../config/database');
const segredos = require('../nucleo/seguranca/segredos');
const modelosConsultor = require('../nucleo/ia/modelos-consultor');
const { resolverBrandingPublico } = require('../services/tenant-public.service');

const SLUG_FALLBACK = process.env.CONSULTOR_SLUG || process.env.DEV_TENANT || '';

function resolverModeloPadrao(slug) {
  if (segredos.obter('CONSULTOR_MODELO_PADRAO')) return segredos.obter('CONSULTOR_MODELO_PADRAO');
  if (segredos.chaveAnthropic(slug)) return segredos.obter('ANTHROPIC_MODEL', 'claude-haiku-4-5');
  if (segredos.chaveOpenai(slug)) return 'gpt-5.4-mini';
  return modelosConsultor.PADRAO || 'claude-haiku-4-5';
}

function consultorContext(req, res, next) {
  if (req.tenant?.id && req.db?.tenant) {
    if (!req.tenant.consultor_modelo) {
      req.tenant.consultor_modelo = resolverModeloPadrao(req.tenant.slug);
    }
    if (req.tenant.consultor_limite_usd == null) {
      req.tenant.consultor_limite_usd = Number(process.env.CONSULTOR_LIMITE_USD_DEFAULT) || 2;
    }
    return next();
  }

  // Fallback dev sem central provisionada ? mesmo pacote Cérebro (n?o só consultor).
  const { MODULOS_PADRAO_CEREBRO, PACOTES } = require('../nucleo/entitlements/catalogo');
  const tenantFallback = { slug: SLUG_FALLBACK };
  const branding = resolverBrandingPublico(tenantFallback) || {};
  req.db = { tenant: pool, referencia: pool, central: pool };
  req.tenant = {
    slug: SLUG_FALLBACK,
    nome: branding.nomeEscritorio || SLUG_FALLBACK,
    consultor_modelo: resolverModeloPadrao(SLUG_FALLBACK),
    max_companies: Number(process.env.CONSULTOR_MAX_COMPANIES) || 999,
    consultor_limite_usd: process.env.CONSULTOR_LIMITE_USD != null
      ? Number(process.env.CONSULTOR_LIMITE_USD)
      : 2,
    modulos: [...MODULOS_PADRAO_CEREBRO],
    pacote: PACOTES.CEREBRO,
  };
  next();
}

module.exports = { consultorContext, SLUG: SLUG_FALLBACK, resolverModeloPadrao };
