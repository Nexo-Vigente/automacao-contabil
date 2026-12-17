/**
 * Compatibilidade: PDFs antigos importavam cps-tenant-config.
 * Fonte real = marca-escritorio.service (banco + logo em data/marca-escritorio/{slug}/).
 */
const marcaSvc = require('./marca-escritorio.service');
const { formatarCrc } = marcaSvc;

/** @deprecated use isMarcaEscritorioError */
class CpsTenantConfigError extends marcaSvc.MarcaEscritorioError {
  constructor(message, opts = {}) {
    super(message, opts);
    this.name = 'CpsTenantConfigError';
  }
}

function isCpsTenantConfigError(err) {
  return marcaSvc.isMarcaEscritorioError(err) || err?.name === 'CpsTenantConfigError';
}

async function requireCpsTenantConfig(slug) {
  const m = await marcaSvc.requireMarcaEscritorio(slug);
  return {
    marca_linha1: m.marca_linha1,
    marca_linha2: m.marca_linha2,
    cores: {
      primaria: m.cor_primaria,
      barra_topo: m.cor_barra_topo,
      accent: m.cor_accent,
    },
    contratado: {
      cnpj: m.cnpj,
      razao_social: m.razao_social,
      nome_fantasia: m.nome_fantasia,
    },
    contador: { nome: m.contador_nome, crc: formatarCrc(m.contador_crc), cpf: m.contador_cpf },
    pagamento: {
      metodo: m.pagamento_metodo || 'pix',
      pix_chave: m.pix_chave,
    },
    foro: m.foro,
    honorarios_livres: true,
    logo_path: m.logo_path,
    _marca: m,
  };
}

async function requireTenantLogoPath(slug) {
  const m = await marcaSvc.requireMarcaEscritorio(slug);
  return m.logo_path;
}

async function loadCpsTenantConfig(slug) {
  return marcaSvc.loadMarcaEscritorio(slug);
}

function tenantUsaHonorariosLivres(slug) {
  // Pacote Cérebro / não-CI: honorários livres. CI (3 variantes) = false via allowlist no cps.service.
  void slug;
  return true;
}

function clearCpsTenantConfigCache() {
  /* marca vem do banco — sem cache de arquivo */
}

module.exports = {
  CpsTenantConfigError,
  isCpsTenantConfigError,
  loadCpsTenantConfig,
  requireCpsTenantConfig,
  requireTenantLogoPath,
  resolveTenantLogoPath: requireTenantLogoPath,
  clearCpsTenantConfigCache,
  tenantUsaHonorariosLivres,
  CADASTRO_HINT: marcaSvc.CADASTRO_HINT,
};
