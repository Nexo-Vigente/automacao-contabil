/**
 * Montador — Anexo LC 214 (páginas separadas, acima da auditoria).
 * Visual = design system do PDF Reforma v2 (tema do escritório).
 */
'use strict';

const H1 = require('../documento-v2/blocos/H1-header');
const L1 = require('./blocos/L1-texto-lei');
const blocosAtivos = require('./blocos-ativos');
const { resolverTema, cssVarsDoTema } = require('../documento-v2/tema');

const REGISTRO = { H1, L1 };
const BLOCOS_HEADER = new Set(['H1']);

const EXTRA_CSS = `
.page--anexo-lc214{page-break-before:always;break-before:page}
@media screen{
  .page--anexo-lc214{margin-top:28px;padding-top:18px;border-top:2px dashed #c4ccd6}
}
.bloco-L1 .lc-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-L1 .lc-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-L1 .lc-art{margin:12px 0 0;padding:12px 14px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd}
.bloco-L1 .lc-art__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 6px;flex-wrap:wrap}
.bloco-L1 .lc-art__t{font-size:12px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-L1 .lc-art__perfil{margin:0 0 6px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-L1 .lc-art__ativ{margin:0 0 10px;padding:10px 12px;background:linear-gradient(90deg,#f6f7f9 0%,#fbfcfd 55%);border-radius:8px;border:1.5px solid var(--line,#e6e8ec);border-left:4px solid var(--brand,var(--surface,var(--navy,#15223f)))}
.bloco-L1 .lc-art__ativ-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px;flex-wrap:wrap}
.bloco-L1 .lc-art__ativ-lab{font-size:8px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--brand,var(--surface,var(--navy,#15223f)))}
.bloco-L1 .lc-art__ativ-cnae{font-size:15px;font-weight:800;line-height:1.2;color:var(--ink,#1f2733);letter-spacing:.02em}
.bloco-L1 .lc-art__ativ-nome{margin:3px 0 0;font-size:9.5px;line-height:1.35;color:var(--muted,#5a6473);font-weight:600}
.bloco-L1 .lc-art__ativ-fat{font-size:7.5px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0;border-radius:4px;padding:2px 7px}
.bloco-L1 .lc-art__ativ-semfat{font-size:7.5px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:#5a6473;background:#eef1f4;border:1px solid #c4ccd6;border-radius:4px;padding:2px 7px}
.bloco-L1 .lc-sep-fat{border:0;height:0;border-top:2px dashed #c4ccd6;margin:22px 0 14px}
.bloco-L1 .lc-sep-fat-lab{margin:0 0 10px;font-size:9px;font-weight:800;letter-spacing:.35px;text-transform:uppercase;color:var(--muted,#5a6473)}
.bloco-L1 .lc-art--fat{border-color:#cfe6d8}
.bloco-L1 .lc-art__ativ-txt{font-size:9.5px;line-height:1.35;color:var(--ink,#1f2733)}
.bloco-L1 .lc-art__remissao{margin:0 0 10px;padding:7px 10px;font-size:8.5px;line-height:1.4;color:var(--muted,#5a6473);background:#f3f5f8;border:1px solid #e1e5eb;border-radius:6px;border-left:3px solid #c4ccd6}
.bloco-L1 .lc-badge--padrao-ativ{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-L1 .lc-lei__nota{margin:8px 0 4px;padding:7px 9px;font-size:8.5px;line-height:1.4;color:#3a4553;background:#f7f8fa;border:1px dashed #c4ccd6;border-radius:6px}
.bloco-L1 .lc-lei__abriu--padrao .lc-lei__linha--aberta{border-color:#7eb0d9;border-left-color:#1a4f8a;background:linear-gradient(90deg,#eef5fb 0%,#fff 72%)}
.bloco-L1 .lc-tese--padrao{color:#1a4f8a}
.bloco-L1 .lc-tese--padrao .lc-tese__box{border-color:#7eb0d9;background:#f3f8fc}
.bloco-L1 .lc-tese--padrao .lc-tese__n{background:#1a4f8a}
.bloco-L1 .lc-art__badges{display:flex;flex-wrap:wrap;gap:4px;align-items:center;justify-content:flex-end}
.bloco-L1 .lc-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;white-space:nowrap}
.bloco-L1 .lc-badge--redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-L1 .lc-badge--padrao{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-L1 .lc-badge--entra{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-L1 .lc-badge--duvida{color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a}
.bloco-L1 .lc-badge--fora{color:#5a6473;background:#eef1f4;border:1px solid #c4ccd6}
.bloco-L1 .lc-lei{margin:4px 0 0}
.bloco-L1 .lc-lei__linha{font-size:9.5px;line-height:1.45;color:var(--ink,#1f2733);margin:0 0 5px;padding:0 0 0 8px;border-left:2px solid #e8ecf1}
.bloco-L1 .lc-lei__linha--artigo{font-weight:800;font-size:10px;border-left-color:var(--brand,var(--surface,var(--navy,#15223f)));padding-left:10px;margin-bottom:8px}
.bloco-L1 .lc-lei__linha--paragrafo{font-weight:700;border-left-color:var(--gold,#c6a23a)}
.bloco-L1 .lc-lei__linha--inciso{padding-left:14px;border-left-color:var(--gold,#c6a23a);background:#fff;border-radius:0 4px 4px 0;padding-top:3px;padding-bottom:3px;padding-right:6px}
.bloco-L1 .lc-lei__linha--alinea{padding-left:22px;font-size:9px;color:#2a3340;border-left-color:#d5dbe6}
.bloco-L1 .lc-lei__linha--texto{border-left-color:transparent;padding-left:0}
.bloco-L1 .lc-lei__abriu{margin:10px 0 12px;padding:0 0 2px}
.bloco-L1 .lc-lei__linha--aberta{border-left:3px solid var(--brand,var(--surface,var(--navy,#15223f)));background:linear-gradient(90deg,#f6f7f9 0%,#fff 70%);border:1px solid var(--line,#e6e8ec);border-left-width:3px;border-left-color:var(--brand,var(--surface,var(--navy,#15223f)));border-radius:7px;padding:9px 11px;margin:0}
.bloco-L1 .lc-lei__abriu--duvida .lc-lei__linha--aberta{border-color:#e8d56a;border-left-color:#c6a23a;background:linear-gradient(90deg,#fffceb 0%,#fff 72%)}
.bloco-L1 .lc-lei__abriu--entra .lc-lei__linha--aberta{border-color:#8fcdb0;border-left-color:#1b6b3a;background:linear-gradient(90deg,#f0faf4 0%,#fff 72%)}
.bloco-L1 .lc-lei__abriu--excluido .lc-lei__linha--aberta,.bloco-L1 .lc-lei__abriu--fora .lc-lei__linha--aberta{border-color:#c4ccd6;border-left-color:#5a6473;background:linear-gradient(90deg,#f4f6f8 0%,#fff 72%)}
.bloco-L1 .lc-lei__linha-inner{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
.bloco-L1 .lc-lei__txt{flex:1;min-width:0;font-weight:800}
.bloco-L1 .lc-tese{display:grid;grid-template-columns:12px minmax(0,1fr);gap:0 0;margin:0 0 0 10px;position:relative}
.bloco-L1 .lc-tese__rail{width:12px;position:relative}
.bloco-L1 .lc-tese__rail:before{content:"";position:absolute;left:4px;top:0;bottom:12px;width:2px;background:currentColor;opacity:.55}
.bloco-L1 .lc-tese__rail:after{content:"";position:absolute;left:4px;bottom:8px;width:10px;height:10px;border-left:2px solid currentColor;border-bottom:2px solid currentColor;border-radius:0 0 0 3px;opacity:.85}
.bloco-L1 .lc-tese--entra{color:#1b6b3a}
.bloco-L1 .lc-tese--duvida{color:#c6a23a}
.bloco-L1 .lc-tese--fora{color:#5a6473}
.bloco-L1 .lc-tese__box{border:1px solid #e1e5eb;border-radius:8px;background:#fff;padding:11px 12px;box-shadow:0 1px 0 rgba(31,39,51,.04);margin-top:6px}
.bloco-L1 .lc-tese--entra .lc-tese__box{border-color:#8fcdb0;background:#f4fbf7}
.bloco-L1 .lc-tese--duvida .lc-tese__box{border-color:#e0cc3a;background:#fffceb}
.bloco-L1 .lc-tese--fora .lc-tese__box{border-color:#c4ccd6;background:#f7f8fa}
.bloco-L1 .lc-tese__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 5px;flex-wrap:wrap}
.bloco-L1 .lc-tese__tit{font-size:10.5px;font-weight:800;color:var(--ink,#1f2733);letter-spacing:.01em}
.bloco-L1 .lc-tese__meta{font-size:8.5px;line-height:1.4;color:var(--muted,#5a6473);margin:0 0 9px;padding-bottom:7px;border-bottom:1px solid rgba(31,39,51,.08)}
.bloco-L1 .lc-tese__body{font-size:9px;line-height:1.5;color:var(--ink,#1f2733)}
.bloco-L1 .lc-tese__p{margin:0 0 7px}
.bloco-L1 .lc-tese__p:last-child{margin-bottom:0}
.bloco-L1 .lc-tese__ponto{display:grid;grid-template-columns:16px minmax(0,1fr);gap:6px;align-items:start;margin:0 0 8px}
.bloco-L1 .lc-tese__n{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;font-size:7.5px;font-weight:800;line-height:1;color:#fff;background:var(--brand,var(--surface,var(--navy,#15223f)));margin-top:1px}
.bloco-L1 .lc-tese--duvida .lc-tese__n{background:#c6a23a}
.bloco-L1 .lc-tese--entra .lc-tese__n{background:#1b6b3a}
.bloco-L1 .lc-tese__reco{margin:8px 0 0;padding:8px 9px;border-radius:6px;background:rgba(255,255,255,.72);border:1px dashed rgba(31,39,51,.18)}
.bloco-L1 .lc-tese__reco-lab{display:block;font-size:7.5px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--muted,#5a6473);margin:0 0 3px}
.bloco-L1 .lc-tese__reco .lc-tese__p{margin:0}
.bloco-L1 .lc-tese__fonte{font-size:7.5px;font-weight:700;letter-spacing:.3px;text-transform:uppercase;color:#1a4f8a;background:#e8f1fa;border:1px solid #b7d0e8;border-radius:999px;padding:1px 6px}
.bloco-L1 .lc-tese__sec{margin:0 0 9px}
.bloco-L1 .lc-tese__sec:last-child{margin-bottom:0}
.bloco-L1 .lc-tese__sec-t{font-size:8px;font-weight:800;letter-spacing:.35px;text-transform:uppercase;color:var(--muted,#5a6473);margin:0 0 4px}
.bloco-L1 .lc-tese__chain{font-size:8.5px;line-height:1.45;margin:0 0 3px;padding-left:8px;border-left:2px solid rgba(26,79,138,.25);color:var(--ink,#1f2733);word-break:break-word}
.bloco-L1 .lc-art__lei-lab{margin:12px 0 6px;font-size:8px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--muted,#5a6473);display:flex;align-items:center;gap:8px}
.bloco-L1 .lc-art__lei-n{font-weight:600;letter-spacing:0;text-transform:none;font-size:8px;color:#8a94a3}
.bloco-L1 .lc-como{margin:10px 0 4px;padding:13px 14px 11px;border:1px solid #e6e2d8;border-left:3px solid var(--brand,var(--surface,var(--navy,#15223f)));border-radius:8px;background:#fbfaf7}
.bloco-L1 .lc-como__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px;flex-wrap:wrap}
.bloco-L1 .lc-como__tit{font-size:11.5px;font-weight:800;color:var(--ink,#1f2733);letter-spacing:.01em}
.bloco-L1 .lc-badge--metodo{color:#7a5a12;background:#f3e9cd;border:1px solid #ddc98c}
.bloco-L1 .lc-como__lead{margin:0}
.bloco-L1 .lc-como__lead--gap{margin-top:8px}
.bloco-L1 .lc-como__lead-t{margin:0 0 3px;font-size:8px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--brand,var(--surface,var(--navy,#15223f)))}
.bloco-L1 .lc-como__lead-p{margin:0;font-size:10px;line-height:1.55;color:var(--ink,#1f2733)}
.bloco-L1 .lc-como__sub{margin:12px 0 6px;font-size:8px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--muted,#5a6473)}
.bloco-L1 .lc-como__sub--forte{color:var(--ink,#1f2733);font-size:8.5px}
.bloco-L1 .lc-como__passo{display:grid;grid-template-columns:20px minmax(0,1fr);gap:9px;align-items:start;margin:0 0 8px;page-break-inside:avoid;break-inside:avoid}
.bloco-L1 .lc-como__n{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;min-width:18px;border-radius:50%;font-size:8px;font-weight:800;color:#fff;background:var(--brand,var(--surface,var(--navy,#15223f)));line-height:1;margin-top:2px}
.bloco-L1 .lc-como__passo-txt{min-width:0}
.bloco-L1 .lc-como__passo-t{margin:0 0 2px;font-size:10px;line-height:1.45;font-weight:800;color:var(--ink,#1f2733)}
.bloco-L1 .lc-como__passo-p{margin:0;font-size:10px;line-height:1.55;color:#2a3340}
.bloco-L1 .lc-como__part{margin:10px 0 0;padding:9px 11px;background:#fff;border:1px solid #e6e2d8;border-radius:6px}
.bloco-L1 .lc-como__part .lc-como__sub{margin:0 0 5px}
.bloco-L1 .lc-como__part-ul{list-style:disc;margin:0 0 0 15px;padding:0}
.bloco-L1 .lc-como__part-ul li{font-size:9.5px;line-height:1.5;margin:0 0 4px;color:#2a3340}
.bloco-L1 .lc-como__res{margin:10px 0 0;padding-top:9px;border-top:1px solid rgba(31,39,51,.1)}
.bloco-L1 .lc-como__res .lc-como__sub{margin:0 0 5px}
.bloco-L1 .lc-como__res-ul{list-style:none;margin:0;padding:0}
.bloco-L1 .lc-como__res-ul li{font-size:9.5px;line-height:1.5;margin:0 0 4px;padding:0 0 0 10px;border-left:2px solid #ddc98c;color:#2a3340}
.bloco-L1 .lc-como__limite{margin:10px 0 0;padding:9px 11px;background:#f4f6f8;border:1px dashed #c4ccd6;border-radius:6px}
.bloco-L1 .lc-como__limite .lc-como__sub{margin:0 0 4px}
.bloco-L1 .lc-como__limite-p{margin:0;font-size:9.5px;line-height:1.5;color:#2a3340}
.bloco-L1 .lc-como__ref{margin:10px 0 2px;padding:6px 10px;font-size:8.5px;line-height:1.4;color:var(--muted,#5a6473);background:#fbfaf7;border:1px solid #e6e2d8;border-left:3px solid #ddc98c;border-radius:6px}
.bloco-L1 .lc-lei__linha--condicao{border-left:3px solid #1a4f8a;background:linear-gradient(90deg,#eef5fb 0%,#fff 75%);border:1px solid #c5daf0;border-left-width:3px;border-left-color:#1a4f8a;border-radius:6px;padding:8px 10px;margin:4px 0;overflow:visible;box-sizing:border-box}
.bloco-L1 .lc-lei__linha--condicao .lc-lei__txt{font-weight:700;overflow-wrap:anywhere;word-break:break-word;min-width:0}
.bloco-L1 .lc-lei__linha--condicao .lc-lei__linha-inner{align-items:flex-start}
.bloco-L1 .lc-badge--cond,.bloco-L1 .lc-badge--cond-linha{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9;flex-shrink:0}
.bloco-L1 .lc-cond{margin:8px 0 4px;padding:12px 12px 10px;border:1px solid #b7d0ea;border-radius:8px;background:#f3f8fc;overflow:visible}
.bloco-L1 .lc-cond__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px;flex-wrap:wrap}
.bloco-L1 .lc-cond__tit{font-size:10.5px;font-weight:800;color:var(--ink,#1f2733);min-width:0;overflow-wrap:anywhere}
.bloco-L1 .lc-cond__lead{margin:0 0 8px;font-size:8.5px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-L1 .lc-cond__ul{list-style:none;margin:0;padding:0}
.bloco-L1 .lc-cond__li{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:8px;align-items:start;margin:0 0 7px;padding:8px 9px;background:#fff;border:1px solid #d6e4f2;border-radius:6px;overflow:visible;box-sizing:border-box}
.bloco-L1 .lc-cond__id{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;min-width:18px;border-radius:50%;padding:0;font-size:8px;font-weight:800;color:#fff;background:#1a4f8a;line-height:1;flex-shrink:0;margin-top:1px}
.bloco-L1 .lc-cond__txt{font-size:9px;line-height:1.45;color:var(--ink,#1f2733);min-width:0;overflow-wrap:anywhere;word-break:break-word}
.bloco-L1 .lc-cond__flag{font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;border-radius:4px;padding:2px 6px;white-space:nowrap}
.bloco-L1 .lc-cond__sub{margin:10px 0 0}
.bloco-L1 .lc-cond__sub-t{font-size:8px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:var(--muted,#5a6473);margin:0 0 4px}
.bloco-L1 .lc-cond__ul--soft{list-style:disc;margin:0 0 0 16px;padding:0}
.bloco-L1 .lc-cond__ul--soft li{font-size:8.5px;line-height:1.4;margin:0 0 3px;color:#2a3340}
.bloco-L1 .lc-cond__ol{margin:0 0 0 16px;padding:0}
.bloco-L1 .lc-cond__ol li{font-size:8.5px;line-height:1.4;margin:0 0 4px;color:#2a3340}
.bloco-L1 .lc-cond__exc{margin:8px 0 0;padding:7px 9px;font-size:8.5px;line-height:1.4;background:#fff8f0;border:1px solid #e8d0a8;border-radius:6px;color:#5a4010}
.bloco-L1 p.txt.muted{color:var(--muted,#5a6473)}
`;

function idsAtivos(opts = {}) {
  if (opts.blocos?.length) {
    return opts.blocos.map((id) => String(id).trim().toUpperCase()).filter(Boolean);
  }
  return (blocosAtivos || ['H1', 'L1']).map((id) => String(id).trim().toUpperCase());
}

async function montarPaginas(opts = {}) {
  const tenantSlug = String(opts.tenantSlug || '').trim().toLowerCase();
  if (!tenantSlug) throw new Error('tenantSlug obrigatório (Anexo LC 214)');

  const ids = idsAtivos(opts);
  const tema = opts.tema || await resolverTema(tenantSlug, opts.temaOverride);
  const ctx = {
    ...(opts.ctx || {}),
    tema,
    tenantSlug,
    tagTitulo: opts.tagTitulo || 'ANEXO LC 214',
    tagSub: opts.tagSub || 'TEXTO DA LEI · REDUTORES',
  };

  const headers = [];
  const bodies = [];
  for (const id of ids) {
    const bloco = REGISTRO[id];
    if (!bloco) {
      throw new Error(`Anexo LC 214: bloco desconhecido ${id}`);
    }
    const html = bloco.render(ctx);
    if (BLOCOS_HEADER.has(id)) headers.push(html);
    else bodies.push(html);
  }

  const page = `<div class="page doc-compact page--flow page--anexo-lc214" data-doc="anexo-lc214-v2">
  ${headers.join('\n')}
  <div class="body">${bodies.join('\n')}</div>
</div>`;

  return {
    pageHtml: page,
    styleHtml: `<style data-anexo-lc214>${cssVarsDoTema(tema)}${EXTRA_CSS}</style>`,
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
};
