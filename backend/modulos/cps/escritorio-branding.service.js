/**
 * Branding do escritório para PDFs — lê marca do banco (Config).
 */
const marcaSvc = require('./marca-escritorio.service');
const { paperTitleFromBrand } = require('./pdf-brand-contrast');

async function getEscritorioBranding(tenantSlug) {
  const m = await marcaSvc.requireMarcaEscritorio(tenantSlug);
  const filete = m.cor_barra_topo || m.cor_accent || '#c6a23a';
  // Título no papel: nunca branco — se accent = filete ou primaria clara, usa a 1ª escura.
  const titulo = paperTitleFromBrand({
    navy: m.cor_primaria,
    gold: filete,
    title: m.cor_accent || '',
  });
  return {
    marca: m.marca_linha1,
    subtitulo: m.marca_linha2,
    nome: [m.marca_linha1, m.marca_linha2].filter(Boolean).join(' · '),
    contadora: m.contador_nome,
    contador_cpf: m.contador_cpf,
    crc: marcaSvc.formatarCrc(m.contador_crc),
    contato: '',
    pix_chave: m.pix_chave,
    pagamento_metodo: m.pagamento_metodo || 'pix',
    navy: m.cor_primaria,
    navy2: m.cor_primaria,
    gold: filete,
    highlight: filete,
    title: titulo,
    logo_path: m.logo_path,
  };
}

module.exports = { getEscritorioBranding, formatarCrc: marcaSvc.formatarCrc };
