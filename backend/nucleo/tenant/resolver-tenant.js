/**
 * Resolve qual escritório (tenant) atende o request.
 *
 * Produção: subdomínio do Host (escritorio.seudominio.com.br → slug escritorio).
 * Dev: variável DEV_TENANT no .env. Sem ela, não há escritório.
 */
const { getCentralPool } = require('../../config/conexao');

const cache = new Map();
const CACHE_MS = 60_000;

/** Registra chaves IA descriptografadas para uso síncrono em segredos.js */
function _registrarChavesTenant(tenant) {
  if (!tenant?.slug) return;
  try {
    const { decryptSensitiveFields } = require('../../utils/encryptFields');
    const segredos = require('../seguranca/segredos');
    const dec = decryptSensitiveFields('escritorios', {
      anthropic_api_key: tenant.anthropic_api_key,
      openai_api_key: tenant.openai_api_key,
    });
    segredos.registrarChavesDb(tenant.slug, {
      anthropic: dec.anthropic_api_key || null,
      openai: dec.openai_api_key || null,
    });
  } catch (_) {}
}

function extrairSlugDoHost(host) {
  if (!host) return null;
  const h = host.split(':')[0].toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1') return null;
  const partes = h.split('.');
  if (partes.length < 3) return null;
  return partes[0];
}

/**
 * @param {import('express').Request} req
 * @returns {Promise<object|null>}
 */
async function resolverTenant(req) {
  const slugHeader = String(req.headers['x-tenant-slug'] || '').toLowerCase().trim();
  const slugEnv = String(process.env.DEV_TENANT || '').trim();
  const slugHost = extrairSlugDoHost(req.headers.host || req.hostname);
  const slugPadrao = String(slugHost || slugEnv).toLowerCase().trim();

  // O header vem do seletor de escritório guardado no navegador. Se ele aponta
  // para um escritório que não existe neste banco (navegador que já abriu outra
  // instalação em localhost), vale o escritório do host ou do DEV_TENANT.
  if (slugHeader && slugHeader !== slugPadrao) {
    const doHeader = await buscarTenantPorSlug(slugHeader);
    if (doHeader) return doHeader;
  }
  return buscarTenantPorSlug(slugPadrao);
}

async function buscarTenantPorSlug(slug) {
  // Segurança: o slug vira nome de banco (plataforma_<slug>). Só aceitar
  // [a-z0-9-] (2–40) — bloqueia injeção/caracteres perigosos vindos do header.
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) {
    return null;
  }

  const cacheKey = slug;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_MS) {
    _registrarChavesTenant(cached.data);
    return cached.data;
  }

  const pool = getCentralPool();
  let result;
  try {
    result = await pool.query(
      `SELECT id, slug, nome, database_name, subdominio, status, modulos, pacote, tema, emails_autorizados, max_companies,
              consultor_limite_usd, consultor_modelo, serpro_ativo, serpro_trial, serpro_ambiente,
              serpro_ultimo_teste_ok, serpro_ultimo_teste_em, serpro_ultimo_teste_ambiente, serpro_ultimo_teste_mensagem,
              anthropic_api_key, openai_api_key
              , ambiente_tipo, demo_owner_escritorio_id, demo_seed_version
       FROM escritorios WHERE slug = $1 AND status = 'ativo' LIMIT 1`,
      [slug]
    );
  } catch (err) {
    const msg = String(err.message || '');
    // Colunas novas ainda não aplicadas → fallback progressivo
    if (!/pacote|serpro_ambiente|serpro_ultimo_teste|ambiente_tipo|demo_owner/i.test(msg)) throw err;
    try {
      result = await pool.query(
        `SELECT id, slug, nome, database_name, subdominio, status, modulos, pacote, tema, emails_autorizados, max_companies,
                consultor_limite_usd, consultor_modelo, serpro_ativo, serpro_trial, serpro_ambiente,
                anthropic_api_key, openai_api_key
         FROM escritorios WHERE slug = $1 AND status = 'ativo' LIMIT 1`,
        [slug]
      );
    } catch (err2) {
      const msg2 = String(err2.message || '');
      if (!/pacote|serpro_ambiente/i.test(msg2)) throw err2;
      result = await pool.query(
        `SELECT id, slug, nome, database_name, subdominio, status, modulos, tema, emails_autorizados, max_companies,
                consultor_limite_usd, consultor_modelo, serpro_ativo, serpro_trial,
                anthropic_api_key, openai_api_key
         FROM escritorios WHERE slug = $1 AND status = 'ativo' LIMIT 1`,
        [slug]
      );
    }
  }

  if (result.rows.length === 0) {
    return null;
  }

  const tenant = result.rows[0];
  if (!tenant.pacote) {
    const mods = Array.isArray(tenant.modulos) ? tenant.modulos : [];
    const temExtraRegime = ['simples', 'lucro_presumido', 'mei'].some((m) => mods.includes(m));
    tenant.pacote = temExtraRegime ? 'completo' : 'cerebro';
  }
  _registrarChavesTenant(tenant);
  cache.set(cacheKey, { ts: Date.now(), data: tenant });
  return tenant;
}

function limparCacheTenant() {
  cache.clear();
}

module.exports = { resolverTenant, extrairSlugDoHost, limparCacheTenant };
