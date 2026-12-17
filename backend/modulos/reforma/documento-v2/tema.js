/**
 * Tema do PDF Reforma v2 — cores + logo do escritório.
 * Preferência: marca do banco (igual PDF atual). Fallback: logo em disco + cores padrão.
 *
 * H1: CSS próprio em blocos/H1-header.js (não depende de documento.css).
 * Demais blocos: ainda usam cssDocumentoV2 (legado) até cada um virar autônomo.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const docPdf = require('../../cps/escritorio-documento-pdf.service');
const { resolvePdfBrandPalette, cssHeaderContrastVars } = require('../../cps/pdf-brand-contrast');

const { pastaMarcaEscritorio } = require('../../../utils/pastas-cliente');

const MARCA_ROOT = pastaMarcaEscritorio();

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function logoPathDoSlug(slug) {
  const dir = path.join(MARCA_ROOT, String(slug || '').toLowerCase());
  for (const n of ['logo.png', 'logo.jpg', 'logo.jpeg', 'logo.webp']) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function enriquecerTema(base) {
  const navy = base.navy || '#15223f';
  const gold = base.gold || '#c6a23a';
  const title = base.title || navy;
  const palette = resolvePdfBrandPalette({ navy, gold, title });
  return {
    ...base,
    navy,
    navy2: base.navy2 || navy,
    gold,
    highlight: base.highlight || gold,
    title,
    plot: palette.plot,
    surface: palette.surface,
    onSurface: palette.onSurface,
    highlightSafe: palette.highlight,
    titleSafe: palette.titleSafe,
    marca: base.marca || 'MARCA',
    subtitulo: base.subtitulo || 'CONTABILIDADE',
    logo_path: base.logo_path || '',
  };
}

function temaFallback(slug) {
  const key = String(slug || '').toLowerCase();
  const fb = {
    marca: 'Escritório',
    subtitulo: 'CONTABILIDADE',
    navy: '#15223f',
    gold: '#c6a23a',
  };
  return enriquecerTema({
    ...fb,
    logo_path: logoPathDoSlug(key),
    _fonte: 'fallback_disco',
  });
}

/**
 * Resolve tema: banco (marca completa) → senão disco + fallback.
 * @param {string} tenantSlug
 * @param {object} [override]
 */
async function resolverTema(tenantSlug, override) {
  if (override && typeof override === 'object') {
    return enriquecerTema({
      ...override,
      logo_path: override.logo_path || logoPathDoSlug(tenantSlug),
      _fonte: 'override',
    });
  }
  try {
    const theme = await docPdf.getPdfTheme(tenantSlug);
    const logo = theme.logo_path || logoPathDoSlug(tenantSlug);
    return enriquecerTema({ ...theme, logo_path: logo, _fonte: 'banco' });
  } catch (_) {
    return temaFallback(tenantSlug);
  }
}

function cssVarsDoTema(tema) {
  const t = enriquecerTema(tema);
  const contrast = cssHeaderContrastVars({
    navy: t.navy,
    gold: t.gold,
    title: t.title,
  });
  return `:root{
  --navy:${t.navy};
  --navy2:${t.navy2};
  --gold:${t.gold};
  --gold-text:${resolvePdfBrandPalette({ navy: t.navy, gold: t.gold, title: t.title }).goldText};
  --title:${t.titleSafe};
  --ink:#1f2733;
  --muted:#5a6473;
  --line:#e6e8ec;
  --soft:#f6f7f9;
  --green:#2f7d52;
  --red:#b1483a;
  ${contrast};
  --brand:var(--surface,${t.navy});
}`;
}

async function cssDocumentoV2(tema, tenantSlug) {
  const basePath = path.join(__dirname, '..', '..', '..', 'data', 'reforma_tributaria', 'documento.css');
  let base = fs.readFileSync(basePath, 'utf8');
  base = base.replace(/^:root\{[^}]+\}\s*/m, '');
  // Reusa extras de contraste/compact do PDF atual (quando banco disponível).
  try {
    return await docPdf.cssDocumento(tenantSlug);
  } catch (_) {
    const extra = `
.brand{display:flex;align-items:center;gap:12px}
.brand h1{font-size:15px;font-weight:800;letter-spacing:.5px;line-height:1.15;margin:0;color:var(--head-fg,#fff)}
.brand p{font-size:9px;letter-spacing:2.2px;color:var(--gold-text,var(--gold));font-weight:700;margin:3px 0 0;line-height:1.15}
.brand--logo .logo-img{height:52px;width:auto;max-width:180px;flex:0 0 auto;object-fit:contain;display:block;background:transparent}
.brand--logo > div{display:flex;flex-direction:column;justify-content:center;min-height:52px}
.head{color:var(--head-fg,#fff)}
.goldrule,.slim{background:var(--gold);height:4px}
`;
    return `${cssVarsDoTema(tema)}\n${base}\n${extra}`;
  }
}

function brandHtml(tema) {
  const linha1 = esc(tema.marca);
  const linha2 = esc(tema.subtitulo);
  const texto = `<div><h1>${linha1}</h1><p>${linha2}</p></div>`;
  const logoUri = docPdf.logoDataUriFromPath(tema.logo_path);
  if (logoUri) {
    return `<div class="brand brand--logo"><img class="logo-img" src="${logoUri}" alt="${linha1}" />${texto}</div>`;
  }
  return `<div class="brand"><div class="logo"><span></span></div>${texto}</div>`;
}

module.exports = {
  esc,
  resolverTema,
  temaFallback,
  cssDocumentoV2,
  cssVarsDoTema,
  brandHtml,
  logoPathDoSlug,
};
