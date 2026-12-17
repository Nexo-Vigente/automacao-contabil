/**
 * Dados públicos do tenant (header, Consultor, título) — multi-tenant.
 * Nome do escritório: tenant.nome (central) + opcional CPS nome_fantasia.
 */
const fs = require('fs');
const path = require('path');

const PLATAFORMA_NOME = 'Nexo Automação Contábil';
const PLATAFORMA_TAGLINE = 'Automação contábil';

/** Config CPS por slug — opcional; retorna null se não existir. */
function loadCpsTenantConfig(slug) {
  const key = String(slug || '').trim().toLowerCase();
  if (!key) return null;
  const filePath = path.join(__dirname, '../data/cps/tenants', key, 'config.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function formatarSlug(slug) {
  return String(slug || '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/** Nome legível para exibição. */
function formatarNomeExibicao(nome) {
  return String(nome || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/** Nome do escritório — prioriza nome fantasia CPS, depois tenant.nome do banco central */
function resolverNomeEscritorio(tenant, cfg) {
  const nomeFantasia = String(cfg?.contratado?.nome_fantasia || '').trim();
  const nomeBanco = String(tenant?.nome || '').trim();
  const slug = String(tenant?.slug || '').trim().toLowerCase();
  const bruto = nomeFantasia || nomeBanco || formatarSlug(slug);
  return formatarNomeExibicao(bruto);
}

function montarTextoHeader(nomeEscritorio) {
  const base = `${PLATAFORMA_NOME} - ${PLATAFORMA_TAGLINE}`;
  if (!nomeEscritorio) return base;
  return `${base} - ${nomeEscritorio}`;
}

function resolverBrandingPublico(tenant) {
  if (!tenant) return null;

  const slug = String(tenant.slug || '').trim().toLowerCase();
  const cfg = loadCpsTenantConfig(slug);
  const nomeEscritorio = resolverNomeEscritorio(tenant, cfg);
  const textoHeader = montarTextoHeader(nomeEscritorio);

  return {
    slug,
    titulo: PLATAFORMA_NOME,
    taglinePlataforma: PLATAFORMA_TAGLINE,
    nomeEscritorio,
    textoHeader,
    tituloDocumento: textoHeader,
  };
}

module.exports = {
  PLATAFORMA_NOME,
  PLATAFORMA_TAGLINE,
  resolverBrandingPublico,
};
