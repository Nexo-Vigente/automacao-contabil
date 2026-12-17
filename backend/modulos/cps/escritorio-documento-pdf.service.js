/**
 * PDF padronizado do escritório — layout Reforma/CPS/Consultor.
 * Cores, marca e logo vêm da Config (banco + data/marca-escritorio/{slug}/).
 */
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer');
const marcaSvc = require('./marca-escritorio.service');
const { getEscritorioBranding, formatarCrc } = require('./escritorio-branding.service');
const { cssHeaderContrastVars, resolvePdfBrandPalette } = require('./pdf-brand-contrast');

const DEFAULT_THEME = {
  navy: '#15223f',
  navy2: '#1b2c4f',
  gold: '#c6a23a',
  highlight: '#c6a23a',
  title: '#15223f',
};

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Tema visual — cores do cadastro de marca. */
async function getPdfTheme(tenantSlug) {
  const branding = await getEscritorioBranding(tenantSlug);
  const navy = branding.navy || DEFAULT_THEME.navy;
  const gold = branding.gold || DEFAULT_THEME.gold;
  const title = branding.title || branding.navy || DEFAULT_THEME.title;
  const palette = resolvePdfBrandPalette({ navy, gold, title });
  return {
    ...branding,
    navy,
    navy2: branding.navy2 || navy || DEFAULT_THEME.navy2,
    gold,
    highlight: branding.highlight || gold,
    title,
    plot: palette.plot,
    surface: palette.surface,
    onSurface: palette.onSurface,
    highlightSafe: palette.highlight,
    titleSafe: palette.titleSafe,
  };
}

function cssThemeVars(theme) {
  const t = theme || DEFAULT_THEME;
  const navy = t.navy || DEFAULT_THEME.navy;
  const goldRaw = t.gold || DEFAULT_THEME.gold;
  const title = t.title || navy || DEFAULT_THEME.title;
  const palette = resolvePdfBrandPalette({ navy, gold: goldRaw, title });
  const contrast = cssHeaderContrastVars({ navy, gold: goldRaw, title });
  // --ink/--muted etc. vivem aqui: o :root do documento.css é removido no merge.
  return `:root{
  --navy:${navy};
  --navy2:${t.navy2 || navy || DEFAULT_THEME.navy2};
  --gold:${goldRaw};
  --gold-text:${palette.goldText};
  --title:${palette.titleSafe};
  --ink:#1f2733;
  --muted:#5a6473;
  --line:#e6e8ec;
  --soft:#f6f7f9;
  --green:#2f7d52;
  --red:#b1483a;
  ${contrast};
  --brand:var(--surface,${navy});
}`;
}

function cssExtra() {
  return `
.stats-fat{grid-template-columns:repeat(3,1fr)}
.stats-fat5{grid-template-columns:repeat(5,1fr)}
.stats-fat .stat.hero .v,.stats-fat5 .stat.hero .v{color:var(--on-surface,#fff)}
.brand{display:flex;align-items:center;gap:12px}
.brand h1{font-size:15px;font-weight:800;letter-spacing:.5px;line-height:1.15;margin:0;color:var(--head-fg,#fff)}
.brand p{font-size:9px;letter-spacing:2.2px;color:var(--gold-text,var(--gold));font-weight:700;margin:3px 0 0;line-height:1.15}
.brand--logo .logo-img{height:52px;width:auto;max-width:180px;flex:0 0 auto;object-fit:contain;display:block;background:transparent}
.brand--logo > div{display:flex;flex-direction:column;justify-content:center;min-height:52px}
/* Tag CPS/CONTRATO no filete (vermelho/dourado) — nunca cinza-claro solto no branco */
.tag{text-align:right;border-left:none;padding:7px 12px;margin-left:12px;background:var(--tag-bg,var(--gold));color:var(--tag-fg,#fff);border-radius:6px;flex:0 0 auto}
.tag b{display:block;font-size:12px;font-weight:800;letter-spacing:.6px;color:inherit}
.tag small{font-size:8.5px;letter-spacing:1.6px;color:inherit;opacity:.92}
.head{color:var(--head-fg,#fff)}
.goldrule,.slim{background:var(--gold);height:4px}
/* Títulos/letras ≠ filete (--gold) e ≠ só fundo do cabeçalho */
.title{color:var(--title-safe,var(--ink,#1f2733))}
.title em{color:var(--title-safe,var(--ink,#1f2733));font-style:normal}
.sec-h h2{color:var(--title-safe,var(--ink,#1f2733))}
.lead b,.alerta p b,p.txt b,.party b{color:var(--title-safe,var(--ink,#1f2733))}
.reco h3,.thesis b,.foot .fb,.comp-block__t,.step .yr{color:var(--title-safe,var(--ink,#1f2733))}
.contract-body{white-space:pre-wrap;font-size:10.5px;line-height:1.55;color:var(--ink);text-align:justify}
.satable-wrap{border:1.5px solid #94a3b8;border-radius:12px;overflow:hidden;margin-top:4px}
.satable tr.band td{background:#e2e8f0;color:var(--title-safe,var(--ink,#1f2733));font-weight:800;border-bottom:none}
.satable tr.band .r{text-align:right}
.satable tr.zebra td{background:#eef2f7}
.satable th,.satable td{padding:7px 12px}
.satable th:first-child,.satable td:first-child{padding-left:14px}
.sim-fator-block{margin-top:12px}
.sim-fator-block:first-child{margin-top:4px}
.sim-fator-block .comp-block__t{margin-bottom:5px}
.sim-fator-block--total{margin-top:14px}
.satable-wrap--total{border-color:var(--surface,var(--navy,#1e3a5f));border-width:2px}
.doc-compact .sim-fator-block{margin-top:9px}
.doc-compact .sim-fator-block:first-child{margin-top:3px}
.doc-compact .sim-fator-block--total{margin-top:11px}
.fat-cresc{display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:10px;margin-top:8px}
.fat-cresc .c{border:1px solid var(--line);border-radius:12px;padding:12px 10px;background:#fff;text-align:center}
.fat-cresc .c .y{font-size:9px;color:var(--muted);font-weight:700;letter-spacing:.4px;text-transform:uppercase}
.fat-cresc .c .p{font-size:14px;font-weight:800;margin:6px 0 4px;color:var(--title-safe,var(--ink,#1f2733))}
.fat-cresc .c .p.up{color:var(--green)}.fat-cresc .c .p.down{color:var(--red)}
.fat-cresc .c .v{font-size:9px;color:var(--muted)}
.sigbox{margin-top:16px;border:1px dashed #c4ccd6;border-radius:12px;padding:14px 16px;background:#fbfcfd;text-align:center}
.sigbox .k{font-size:9px;letter-spacing:.6px;color:var(--muted);font-weight:800;text-transform:uppercase}
.sigbox .n{font-size:11px;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));margin-top:6px}
.sigbox .crc{font-size:9px;color:var(--muted);margin-top:2px}
.satable--fat th:nth-child(3),.satable--fat td:nth-child(3){width:42%;text-align:right}
.satable--fat th:nth-child(1),.satable--fat td:nth-child(1){width:40%}
.satable--fat th:nth-child(2),.satable--fat td:nth-child(2){width:18%}
.stat{border-radius:12px}
.apres{border-radius:12px}
.chartbox{border-radius:12px}
.fat-lead{margin-top:4px;margin-bottom:2px}
/* Faixas escuras / destaques — nunca branco sobre branco */
.stat.hero{background:var(--surface,var(--navy));border-color:var(--surface,var(--navy))}
.stat.hero .k{color:var(--gold-text,var(--gold))}.stat.hero .v{color:var(--on-surface,#fff)}.stat.hero .s{color:var(--on-surface,#fff);opacity:.75}
.satable th{background:var(--surface,var(--navy));color:var(--on-surface,#fff);border-bottom-color:var(--surface,var(--navy))}
.satable--comp thead th,.satable--comp thead th.tot{background:var(--surface,var(--navy));color:var(--on-surface,#fff)}
.satable--comp tbody td.rf{color:var(--highlight,var(--gold))}
.satable--comp tbody td.tot{color:var(--title-safe,var(--ink,#1f2733));background:#fff}
.dcell.rf .dv{color:var(--highlight,var(--gold))}
.dcell.tot{background:var(--surface,var(--navy))}
.dcell.tot .dk{color:var(--gold-text,var(--gold))}
.dcell.tot .dv{color:var(--on-surface,#fff)}
.tcell b{color:var(--title-safe,var(--ink,#1f2733))}
.tcell.tot{background:var(--surface,var(--navy));border-color:var(--surface,var(--navy))}
.tcell.tot span{color:var(--gold-text,var(--gold))}.tcell.tot i{color:var(--on-surface,#fff);opacity:.7}.tcell.tot b{color:var(--on-surface,#fff)}
.simu-row b{color:var(--title-safe,var(--ink,#1f2733))}
.simu-row.total{background:var(--surface,var(--navy))}
.simu-row.total b{color:var(--on-surface,#fff)}
.deadline{background:var(--surface,var(--navy));color:var(--on-surface,#fff)}
.lg-fat:before{background:var(--plot,var(--navy))}
.lg-imp:before{background:var(--highlight,var(--gold))}
.comp-block__t{color:var(--title-safe,var(--ink,#1f2733))}
.enq-item div b{color:var(--title-safe,var(--ink,#1f2733))}
.step .yr{color:var(--title-safe,var(--ink,#1f2733))}
.step:not(:last-child):after{background:var(--highlight,var(--gold))}
.step .dot{background:#fff;border:3px solid var(--highlight,var(--gold))}
.step.full .dot{background:var(--highlight,var(--gold))}
.sec-h .bar{background:var(--highlight,var(--gold))}
.goldrule,.slim{background:var(--highlight,var(--gold))}
.leg b{color:var(--highlight,var(--gold))}
/* Texto no papel — nunca --navy claro; fallback fixo escuro */
.satable--sim .cell-aliq-val .val,
.satable--sim tr.cur .cell-aliq-val .val{color:var(--title-safe,var(--ink,#1f2733))}
.stats .stat:not(.hero)>.v,
.stats .stat:not(.hero) .v{color:var(--title-safe,var(--ink,#1f2733))!important}
.reco-chip b,.foot .fb,.fat-chip b,.sim-kpi b,.af-stat b,.af-cnae-cod{color:var(--title-safe,var(--ink,#1f2733))}
/* Mudança de assunto: linha + ~1 cm entre etapas (não cola) */
.sec + .sec{margin-top:0.5cm;padding-top:0.5cm;border-top:1px solid #d8dee8;position:relative}
.sec + .sec::before{content:'';position:absolute;top:-1px;left:0;width:42px;height:2px;background:var(--gold-text,var(--gold))}
hr.assunto{border:0;margin:0.5cm 0;height:1px;background:#d8dee8;position:relative}
hr.assunto::after{content:'';position:absolute;left:0;top:0;width:42px;height:2px;background:var(--gold-text,var(--gold))}
/* PDF Reforma compacto — conteúdo em sequência, sem página pela metade vazia */
.doc-compact .head{padding:8px 20px}
.doc-compact .brand--logo .logo-img{height:36px;max-width:130px}
.doc-compact .brand--logo > div{min-height:36px}
.doc-compact .body{padding:8px 20px 4px}
.doc-compact .title{font-size:17px;margin-bottom:2px}
.doc-compact .lead{font-size:9.5px;line-height:1.35;margin-bottom:2px}
.doc-compact .sec{margin-top:6px}
.doc-compact .sec + .sec{margin-top:0.5cm;padding-top:0.5cm}
.doc-compact .sec + .ciencia{margin-top:0.5cm;padding-top:0.5cm;border-top:1px solid #d8dee8;position:relative}
.doc-compact .sec + .ciencia::before{content:'';position:absolute;top:-1px;left:0;width:42px;height:2px;background:var(--gold-text,var(--gold))}
.doc-compact .sec-h{margin-bottom:4px;gap:6px}
.doc-compact .sec-h .bar{height:11px}
.doc-compact .sec-h h2{font-size:10px;letter-spacing:.7px}
.doc-compact .apres{gap:10px;row-gap:12px;column-gap:10px;padding:10px 12px;border-radius:7px}
.doc-compact .apres span{margin-bottom:2px;font-size:7px}
.doc-compact .apres b{font-size:9.5px}
.doc-compact .stats{gap:11px}
.doc-compact .stat{padding:10px 12px;border-radius:7px}
.doc-compact .stat .v{font-size:12px;margin-top:3px}
.doc-compact .stat .s{margin-top:4px;font-size:7px}
.doc-compact .stat--fat .v{margin-bottom:2px}
.doc-compact .stat--fat .fat-chips,.doc-compact .fat-chips{gap:9px;margin-top:7px}
.doc-compact .fat-chip{padding:4px 8px;gap:4px}
.doc-compact .tl{padding:5px 8px 4px;border-radius:6px;margin:0}
.doc-compact .step .lb{font-size:7px}
.doc-compact .step .yr{font-size:10px}
.doc-compact .satable th,.doc-compact .satable td{padding:2px 6px}
.doc-compact .satable{font-size:8.5px}
.doc-compact .satable-wrap{margin-top:2px;border-radius:7px}
.doc-compact .das{border-radius:6px;margin-top:4px}
.doc-compact .das .dh{padding:4px 7px;font-size:8px}
.doc-compact .dcell{padding:4px 3px}
.doc-compact .dcell .dv{font-size:8.5px;margin-top:1px}
.doc-compact .satable--tom{font-size:7px}
.doc-compact .satable--tom .nome{max-width:140px}
.doc-compact .satable--credito{font-size:6.5px}
.doc-compact .satable--credito th,.doc-compact .satable--credito td{padding:4px 5px}
.doc-compact .satable--credito th .fase{font-weight:500;opacity:.9;font-size:6px}
.doc-compact .satable--credito tr.credito-tot td{background:#e2e8f0;font-weight:700}
.doc-compact .reco-credito-compras{margin-top:8px}
.doc-compact .reco-chip{min-width:80px;padding:4px 6px}
.doc-compact .reco-chip b{font-size:10px}
.doc-compact .leg{margin-top:2px;font-size:7.5px;line-height:1.3}
.doc-compact .trans{padding:6px 8px;border-radius:6px}
.doc-compact .trow{gap:4px}
.doc-compact .tcell{padding:4px 5px;border-radius:5px}
.doc-compact .tcell b{font-size:10px;margin-top:1px}
.doc-compact .tcell span{font-size:8px}
.doc-compact .tcell i{font-size:7px}
.doc-compact .tarrow{margin:3px 0 2px;font-size:7.5px}
.doc-compact .tlabel{font-size:8px;margin-bottom:4px}
.doc-compact .paths{gap:7px;margin-top:2px}
.doc-compact .path .ph{padding:7px 10px;font-size:11px}
.doc-compact .path ul{padding:7px 10px 8px}
.doc-compact .path li{margin-bottom:3px;font-size:9.5px;line-height:1.3}
.doc-compact .reco{padding:9px 12px;border-radius:8px}
.doc-compact .reco h3{font-size:11px;margin-bottom:4px}
.doc-compact .reco p{font-size:10px;line-height:1.4;margin-bottom:3px}
.doc-compact .deadline{margin-top:4px;padding:4px 8px;font-size:8.5px}
.doc-compact .ciencia{margin-top:8px;padding:7px 10px;border-radius:7px}
.doc-compact .ciencia p{font-size:9px;line-height:1.4}
.doc-compact .sigline{margin-top:8px;gap:18px}
.doc-compact .thesis{padding:8px 10px;border-radius:7px}
.doc-compact .thesis p{font-size:9.8px;line-height:1.4;margin-bottom:4px}
.doc-compact .chartbox{padding:6px 8px 2px;border-radius:8px}
.doc-compact p.txt{font-size:9px;line-height:1.35;margin-bottom:4px}
.doc-compact .foot{padding:5px 20px 7mm}
.doc-compact .slim{height:2px}
.doc-compact .page{padding-bottom:18mm}
.doc-compact .sec-keep{page-break-inside:avoid;break-inside:avoid}
/* Fluxo contínuo: Chrome preenche a folha; sem .page forçado = sem metade vazia */
.doc-compact .page--flow{min-height:0;height:auto;page-break-after:auto;padding-bottom:14mm}
.doc-compact .page--flow .foot{position:relative;left:auto;right:auto;bottom:auto;margin-top:10px}
`;
}

async function cssDocumento(tenantSlug) {
  const basePath = path.join(__dirname, '..', '..', 'data', 'reforma_tributaria', 'documento.css');
  let base = fs.readFileSync(basePath, 'utf8');
  base = base.replace(/^:root\{[^}]+\}\s*/m, '');
  base = base.replace(/\.lg-fat:before\{background:#15223f\}/, '.lg-fat:before{background:var(--plot,var(--navy))}');
  const theme = await getPdfTheme(tenantSlug);
  return `${cssThemeVars(theme)}\n${base}\n${cssExtra()}`;
}

function logoDataUriFromPath(logoPath) {
  if (!logoPath || !fs.existsSync(logoPath)) return null;
  const ext = path.extname(logoPath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : ext === '.svg' ? 'image/svg+xml' : 'image/png';
  const buf = fs.readFileSync(logoPath);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function brandBlockHtml(theme, tenantSlug) {
  const m = await marcaSvc.requireMarcaEscritorio(tenantSlug);
  const linha1 = esc(theme.marca || m.marca_linha1 || 'MARCA');
  const linha2 = esc(theme.subtitulo || m.marca_linha2 || 'CONTABILIDADE');
  const texto = `<div><h1>${linha1}</h1><p>${linha2}</p></div>`;
  const logoUri = logoDataUriFromPath(m.logo_path);
  if (logoUri) {
    return `<div class="brand brand--logo"><img class="logo-img" src="${logoUri}" alt="${linha1}" />${texto}</div>`;
  }
  return `<div class="brand"><div class="logo"><span></span></div>${texto}</div>`;
}

async function headerHtml(tagTitulo, tagSub, tenantSlug) {
  const theme = await getPdfTheme(tenantSlug);
  const brand = await brandBlockHtml(theme, tenantSlug);
  return `${brand}
    <div class="tag"><b>${esc(tagTitulo)}</b><small>${esc(tagSub || '')}</small></div>`;
}

async function headerPageHtml(tagTitulo, tagSub, tenantSlug) {
  const head = await headerHtml(tagTitulo, tagSub, tenantSlug);
  return `<div class="head">${head}</div><div class="goldrule"></div>`;
}

function footHtml(pagLabel, theme, notaRodape) {
  const t = theme || DEFAULT_THEME;
  const crc = formatarCrc(t.crc);
  const nota = notaRodape
    || `Documento elaborado por ${esc(t.nome)}. Responsável técnica: <b>${esc(t.contadora)} — ${esc(crc)}</b>.`;
  return `<div class="foot"><small>${nota}</small>
    <div class="fb">${esc(t.marca)}<span>${esc(crc)}</span><span>${esc(pagLabel)}</span></div></div>`;
}

async function wrapDocumentHtml(pagesHtml, tenantSlug) {
  const css = await cssDocumento(tenantSlug);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>${css}</style></head><body>${pagesHtml}</body></html>`;
}

async function wrapCpsHtml(plainText, {
  tenantSlug,
  mainTitle,
  subtitleLine,
  headerTag,
  headerTagSub,
  titleHtml,
} = {}) {
  const theme = await getPdfTheme(tenantSlug);
  const closingIndex = plainText.indexOf('E, para firmeza');
  const body = esc(closingIndex >= 0 ? plainText.slice(0, closingIndex) : plainText);
  const closing = closingIndex >= 0 ? esc(plainText.slice(closingIndex)) : '';
  const signatureBlock = `<div style="break-inside:avoid;page-break-inside:avoid">${closing ? `<pre class="contract-body">${closing}</pre>` : ''}${assinaturaContadorHtml(theme)}</div>`;
  const marca = await marcaSvc.requireMarcaEscritorio(tenantSlug);
  const footerTheme = marca.organizacao_crc ? { ...theme, crc: marca.organizacao_crc } : theme;
  const titulo = mainTitle || 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS (CPS)';
  const sub = subtitleLine || 'Contrato de Prestação de Serviços Contábeis';
  const tag = headerTag || 'CPS';
  const tagSub = headerTagSub || 'CONTRATO';
  // Título grande: CPS padrão; Distrato/Carta passam titleHtml próprio.
  const tituloVisual = titleHtml || 'Contrato de <em>Prestação de Serviços</em>';
  const head = await headerPageHtml(tag, tagSub, tenantSlug);
  const page = `<div class="page">${head}
  <div class="body">
    <div class="title">${tituloVisual}</div>
    <p class="lead"><b>${esc(titulo)}</b> — ${esc(sub)}</p>
    <div class="sec"><pre class="contract-body">${body}</pre></div>
    ${signatureBlock}
  </div>${footHtml('CPS', footerTheme, `Documento gerado eletronicamente por ${esc(theme.nome)}.`)}</div>`;
  return wrapDocumentHtml(page, tenantSlug);
}

function assinaturaContadorHtml(theme) {
  const t = theme || DEFAULT_THEME;
  return `<div class="sigbox"><div class="k">Contadora responsável</div>
    <div class="n">${esc(t.contadora)}</div><div class="crc">${esc(formatarCrc(t.crc))}</div></div>`;
}

const ARGS_CHROME = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--no-zygote',
];

async function lancarChrome() {
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;
  return puppeteer.launch({
    headless: 'new',
    ...(executablePath ? { executablePath } : {}),
    args: ARGS_CHROME,
    timeout: 60000,
    protocolTimeout: 120000,
  });
}

async function _htmlToPdfCore(html, opts = {}) {
  const t0 = Date.now();
  const waitUntil = opts.waitUntil || 'domcontentloaded';
  const timeout = opts.timeout || 45000;
  let browser;
  try {
    console.log('[PDF] puppeteer.launch…');
    try {
      browser = await lancarChrome();
    } catch (e1) {
      console.log(`[PDF] launch falhou (${e1.message}) — retry em 1.5s…`);
      await new Promise((r) => setTimeout(r, 1500));
      browser = await lancarChrome();
    }
    console.log(`[PDF] chrome ok · ${Date.now() - t0}ms · setContent (${waitUntil})…`);
  } catch (e) {
    throw new Error(`Não foi possível iniciar o gerador de PDF (Chrome): ${e.message}`);
  }
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);
    await page.setContent(html, { waitUntil, timeout });
    console.log(`[PDF] setContent ok · ${Date.now() - t0}ms · page.pdf…`);
    const pdf = await page.pdf({
      format: opts.format || 'A4',
      landscape: opts.landscape === true,
      printBackground: true,
      margin: opts.margin || { top: '0', bottom: '0', left: '0', right: '0' },
      displayHeaderFooter: opts.displayHeaderFooter === true,
      headerTemplate: opts.headerTemplate || '<div></div>',
      footerTemplate: opts.footerTemplate || '<div></div>',
      timeout,
    });
    console.log(`[PDF] pronto · ${pdf.length} bytes · ${Date.now() - t0}ms`);
    return Buffer.from(pdf);
  } finally {
    try {
      await browser.close();
    } catch (_) {
      /* ignore */
    }
  }
}

/** Fila + teto de tempo — evita «Exportando…» eterno se o Chrome travar. */
let _pdfFila = Promise.resolve();
function htmlToPdf(html, opts = {}) {
  const tetoMs = Math.max(opts.timeout || 45000, 60000) + 15000;
  const proximo = _pdfFila.then(() => {
    let timer;
    const trabalho = _htmlToPdfCore(html, opts);
    const teto = new Promise((_, rej) => {
      timer = setTimeout(
        () => rej(new Error(`Geração de PDF excedeu ${Math.round(tetoMs / 1000)}s. Tente de novo.`)),
        tetoMs,
      );
    });
    return Promise.race([trabalho, teto]).finally(() => clearTimeout(timer));
  });
  _pdfFila = proximo.catch(() => {});
  return proximo;
}

module.exports = {
  esc,
  getPdfTheme,
  cssDocumento,
  cssThemeVars,
  headerHtml,
  headerPageHtml,
  brandBlockHtml,
  logoDataUriFromPath,
  footHtml,
  wrapDocumentHtml,
  wrapCpsHtml,
  assinaturaContadorHtml,
  htmlToPdf,
};
