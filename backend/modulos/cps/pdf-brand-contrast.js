/**
 * Paleta de marca para PDFs — nunca texto/traço claro sumindo no papel branco.
 *
 * 3 cores do cadastro:
 *   navy  = cor_primaria (fundo do cabeçalho)
 *   gold  = cor_barra_topo (filete / destaque)
 *   title = cor_accent (títulos)
 *
 * Derivados (sempre legíveis no corpo branco):
 *   surface / on-surface — faixas escuras (thead, hero, total)
 *   plot — gráficos (barras/curvas)
 *   highlight — células “vira IBS/CBS” (.rf)
 *   title-safe — títulos/totais no papel
 */

function parseHex(hex) {
  let h = String(hex || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

const INK_FALLBACK = '#1f2733';
const SURFACE_FALLBACK = '#15223f';

function relativeLuminance(hex) {
  const rgb = parseHex(hex);
  // Cor inválida = tratar como clara (não usar como tinta no papel).
  if (!rgb) return 1;
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

function isLightColor(hex) {
  return relativeLuminance(hex) > 0.55;
}

function contrastOn(bg) {
  return isLightColor(bg) ? '#1f2733' : '#ffffff';
}

function mutedOn(bg) {
  return isLightColor(bg) ? '#5a6473' : '#c8d0dc';
}

/** Primeira cor escura o bastante para pintar no papel branco. */
function firstDark(...candidates) {
  for (const c of candidates) {
    const c0 = String(c || '').trim();
    if (c0 && !isLightColor(c0)) return c0;
  }
  return SURFACE_FALLBACK;
}

/**
 * Cor de título/texto no papel a partir das 3 cores da Config.
 * Nunca devolve branco/claro — cabeçalho claro + filete vermelho continua legível.
 */
function paperTitleFromBrand({ navy, gold, title } = {}) {
  return firstDark(title, gold, navy, SURFACE_FALLBACK);
}

/**
 * @param {{ navy?: string, gold?: string, title?: string }} colors
 */
function resolvePdfBrandPalette({ navy, gold, title } = {}) {
  const headBg = navy || '#15223f';
  const accent = gold || '#c6a23a';
  const titleRaw = title || headBg;

  const surface = firstDark(headBg, titleRaw, accent);
  const plot = firstDark(accent, titleRaw, headBg);
  const highlight = firstDark(accent, titleRaw, headBg);
  const titleSafe = paperTitleFromBrand({ navy: headBg, gold: accent, title: titleRaw });

  return {
    headBg,
    headFg: contrastOn(headBg),
    headMuted: mutedOn(headBg),
    tagBg: accent,
    tagFg: contrastOn(accent),
    headIsLight: isLightColor(headBg),
    surface,
    onSurface: contrastOn(surface),
    plot,
    highlight,
    titleSafe,
    ink: INK_FALLBACK,
    gold: accent,
    goldText: (() => {
      if (String(accent).toLowerCase() === String(headBg).toLowerCase()) {
        return isLightColor(headBg) ? '#5a6473' : '#c8d4d6';
      }
      if (isLightColor(headBg) && isLightColor(accent)) return '#5a6473';
      return isLightColor(accent) ? firstDark(titleRaw, headBg, accent) : accent;
    })(),
  };
}

function headerContrastVars(colors) {
  const p = resolvePdfBrandPalette(colors);
  return {
    headFg: p.headFg,
    headMuted: p.headMuted,
    tagBg: p.tagBg,
    tagFg: p.tagFg,
    headIsLight: p.headIsLight,
  };
}

function cssHeaderContrastVars(colors) {
  const p = resolvePdfBrandPalette(colors);
  return [
    `--head-fg:${p.headFg}`,
    `--head-muted:${p.headMuted}`,
    `--tag-bg:${p.tagBg}`,
    `--tag-fg:${p.tagFg}`,
    `--surface:${p.surface}`,
    `--on-surface:${p.onSurface}`,
    `--plot:${p.plot}`,
    `--highlight:${p.highlight}`,
    `--title-safe:${p.titleSafe}`,
  ].join(';');
}

module.exports = {
  INK_FALLBACK,
  SURFACE_FALLBACK,
  parseHex,
  relativeLuminance,
  isLightColor,
  contrastOn,
  mutedOn,
  firstDark,
  paperTitleFromBrand,
  resolvePdfBrandPalette,
  headerContrastVars,
  cssHeaderContrastVars,
};
