/**
 * Montador PDF Auditoria v2 — tipagem A/B/C no visual do PDF Reforma.
 */
'use strict';

const H1 = require('../documento-v2/blocos/H1-header');
const P0 = require('./blocos/P0-base');
const blocosAtivos = require('./blocos-ativos');
const { resolverTema, cssVarsDoTema, esc } = require('../documento-v2/tema');

const REGISTRO = { H1, P0 };
const BLOCOS_HEADER = new Set(['H1']);

const EXTRA_CSS = `
.page--auditoria{page-break-before:always;break-before:page}
@media screen{
  .page--auditoria{margin-top:28px;padding-top:18px;border-top:2px dashed #c4ccd6}
}
.bloco-P0 .aud-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-P0 .aud-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-P0 .aud-meta{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 12px;font-size:9.5px;color:var(--muted,#5a6473)}
.bloco-P0 .aud-meta b{color:var(--ink,#1f2733)}
.bloco-P0 .aud-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0 0 14px}
.bloco-P0 .aud-stat{border:1.5px solid #c8d0dc;border-radius:8px;padding:8px 10px;background:#fff}
.bloco-P0 .aud-stat__k{display:block;font-size:7.5px;font-weight:800;letter-spacing:.35px;text-transform:uppercase;color:var(--muted,#5a6473);margin-bottom:2px}
.bloco-P0 .aud-stat b{display:block;font-size:11px;font-weight:800;color:var(--ink,#1f2733)}
.bloco-P0 .aud-stat small{display:block;font-size:7.5px;color:var(--muted,#5a6473);margin-top:3px}
.bloco-P0 .aud-stat--ok{border-color:#16a34a}
.bloco-P0 .aud-stat--ok b{color:#15803d}
.bloco-P0 .aud-stat--a{border-color:#d97706}
.bloco-P0 .aud-stat--a b{color:#b45309}
.bloco-P0 .aud-stat--b{border-color:var(--gold,#c6a23a)}
.bloco-P0 .aud-stat--c{border-color:#7eb0d9}
.bloco-P0 .aud-sec{margin:14px 0 0}
.bloco-P0 .aud-sec__t{font-size:11px;font-weight:800;color:var(--ink,#1f2733);margin:0 0 6px;padding-bottom:4px;border-bottom:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));display:inline-block}
.bloco-P0 .aud-leg{font-size:8.5px;color:var(--muted,#5a6473);margin:0 0 8px;line-height:1.4}
.bloco-P0 .aud-leg--warn{color:#b45309}
.bloco-P0 .aud-esp{margin-top:10px}
.bloco-P0 .aud-esp__h{margin:0 0 5px;font-size:9.5px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:var(--ink,#1f2733)}
.bloco-P0 .aud-pill{display:inline-block;padding:1px 6px;border-radius:4px;font-size:7.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase}
.bloco-P0 .aud-pill--ok{background:#dcfce7;color:#15803d}
.bloco-P0 .aud-pill--a{background:#ffedd5;color:#c2410c}
.bloco-P0 .aud-pill--b{background:#fef3c7;color:#a16207}
.bloco-P0 .aud-pill--c{background:#e0f2fe;color:#0369a1}
.bloco-P0 .aud-pill--c1{background:#e0f2fe;color:#0369a1}
.bloco-P0 .aud-pill--c2{background:#ede9fe;color:#6d28d9}
.bloco-P0 .aud-desc{font-size:8px;line-height:1.3;color:#334155;max-width:160px}
.bloco-P0 .aud-tab td.r,.bloco-P0 .aud-tab th.r{text-align:right}
.bloco-P0 .aud-row--a td{background:#fffbf5}
.bloco-P0 .aud-row--b td{background:#fffceb}
.bloco-P0 .aud-row--c td{background:#f8fcff}
.bloco-P0 .aud-row--c1 td{background:#f8fcff}
.bloco-P0 .aud-row--c2 td{background:#faf9ff}
.bloco-P0 .aud-flow,.bloco-P0 .aud-tab{page-break-inside:auto;break-inside:auto}
.bloco-P0 .aud-tab tr{page-break-inside:avoid;break-inside:avoid}
.bloco-P0 .aud-tab thead{display:table-header-group}
.bloco-P0 .aud-ok{margin:8px 0 0;padding:14px 16px;border:1px solid #8fcdb0;border-radius:8px;background:linear-gradient(90deg,#f0faf4 0%,#fbfcfd 70%);border-left:4px solid #1b6b3a}
.bloco-P0 .aud-ok__tit{font-size:12px;font-weight:800;color:#1b6b3a;margin:0 0 6px}
.bloco-P0 .aud-ok__txt{margin:0;font-size:9.5px;line-height:1.45;color:var(--ink,#1f2733)}
@media screen and (max-width:720px){
  .bloco-P0 .aud-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
}
`;

function idsAtivos(opts = {}) {
  if (opts.blocos?.length) {
    return opts.blocos.map((id) => String(id).trim().toUpperCase()).filter(Boolean);
  }
  return (blocosAtivos || ['H1', 'P0']).map((id) => String(id).trim().toUpperCase());
}

async function montarPaginas(opts = {}) {
  const tenantSlug = String(opts.tenantSlug || '').trim().toLowerCase();
  if (!tenantSlug) throw new Error('tenantSlug obrigatório (auditoria v2)');

  const ids = idsAtivos(opts);
  const tema = opts.tema || await resolverTema(tenantSlug, opts.temaOverride);
  const ctx = {
    ...(opts.ctx || {}),
    tema,
    tenantSlug,
    tagTitulo: opts.tagTitulo || 'AUDITORIA',
    tagSub: opts.tagSub || 'EMISSÃO · CÓDIGO × CNAE',
  };

  const headers = [];
  const bodies = [];
  for (const id of ids) {
    const bloco = REGISTRO[id];
    if (!bloco) {
      throw new Error(`Auditoria: bloco desconhecido ${id}. Disponíveis: ${Object.keys(REGISTRO).join(', ')}`);
    }
    const html = bloco.render(ctx);
    if (BLOCOS_HEADER.has(id)) headers.push(html);
    else bodies.push(html);
  }

  const page = `<div class="page doc-compact page--flow page--auditoria" data-doc="auditoria-v2">
  ${headers.join('\n')}
  <div class="body">${bodies.join('\n')}</div>
</div>`;

  return {
    pageHtml: page,
    styleHtml: `<style data-aud-v2>${cssVarsDoTema(tema)}${EXTRA_CSS}</style>`,
    ids,
    tema,
  };
}

function listarBlocos() {
  return Object.values(REGISTRO).map((b) => ({ ...b.META }));
}

module.exports = {
  REGISTRO,
  idsAtivos,
  listarBlocos,
  montarPaginas,
  EXTRA_CSS,
  esc,
};
