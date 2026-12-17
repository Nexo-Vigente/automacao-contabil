/**
 * Montador do PDF Reforma v2 — blocos atômicos.
 * Hub + Gerar PDF usam blocos-ativos.js.
 */
'use strict';

const docPdf = require('../../cps/escritorio-documento-pdf.service');
const { resolverTema, cssDocumentoV2, cssVarsDoTema, esc } = require('./tema');
const blocosAtivos = require('./blocos-ativos');
const H1 = require('./blocos/H1-header');
const A1 = require('./blocos/A1-intro');
const A2 = require('./blocos/A2-dados-empresa');
const A3 = require('./blocos/A3-timeline');
const B0 = require('./blocos/B0-base-analise');
const B1 = require('./blocos/B1-como-esta-hoje');
const B2 = require('./blocos/B2-composicao-das');
const B3 = require('./blocos/B3-tabela-simples');
const C0 = require('./blocos/C0-base-simulacao');
const C0D = require('./blocos/C0D-emissao-cnae');
const C0N = require('./blocos/C0N-notas-entrada');
const C0T = require('./blocos/C0T-tomadores');
const C0E = require('./blocos/C0e-enquadramento');
const C1 = require('./blocos/C1-o-que-muda');
const C2 = require('./blocos/C2-simulacao');
const C3 = require('./blocos/C3-fornecedores');
const C4 = require('./blocos/C4-credito-compras');

/** Blocos que ficam fora do .body (faixa de marca). */
const BLOCOS_HEADER = new Set(['H1']);

const REGISTRO = {
  H1,
  A1,
  A2,
  A3,
  B0,
  B1,
  B2,
  B3,
  C0,
  C0D,
  C0N,
  C0T,
  C0E,
  C1,
  C2,
  C3,
  C4,
};

const DOC_V2_CSS = `
/* H1 — CSS do próprio bloco (sem documento.css legado) */
${H1.css()}
/* Separador fixo entre seções do corpo (sempre — facilita leitura no hub e no PDF) */
.doc-v2-sep{border:0;height:0;border-top:1px solid #e1e5eb;margin:18px 0}
/* Respiro header → intro */
.doc-compact .body{padding-top:20px}
.bloco-A1{margin-top:0;padding-top:2px}
.bloco-A2 .a2-ativ-list{margin:0;padding:0 0 0 14px;list-style:disc}
.bloco-A2 .a2-ativ-list li{font-size:10.5px;font-weight:700;color:var(--ink,#1f2733);margin:0 0 2px;line-height:1.35}
.bloco-A2 .a2-cod,.bloco-A2 .a2-nome{font-weight:700;font-size:10.5px;color:var(--ink,#1f2733)}
.bloco-A2 .a2-cod{font-variant-numeric:tabular-nums;white-space:nowrap}
.bloco-A2 .a2-regime{font-weight:700;line-height:1.45}
.bloco-A2 .a2-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:3px;padding:1px 5px;vertical-align:middle;margin:0 0 0 4px;line-height:1.2;white-space:nowrap}
.bloco-A2 .a2-badge--pri{color:#fff;background:var(--gold,#c6a23a);border:1px solid var(--gold,#c6a23a)}
.bloco-A2 .a2-badge--anexo{color:var(--gold,#c6a23a);background:#fff;border:1px solid var(--gold,#c6a23a)}
.bloco-A2 .a2-badge--fator-r{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-A2 .a2-badge--regime{color:#fff;background:var(--brand,var(--surface,var(--navy,#15223f)));border:1px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 4px 2px 0}
/* A3: mapa conceitual HOJE→DEPOIS (3 colunas, sem R$) */
.bloco-A3 .a3-mapa{margin:8px 0 6px}
.bloco-A3 .a3-mapa .trow{grid-template-columns:repeat(3,minmax(0,1fr))}
.bloco-A3 .a3-leg{margin:4px 0 10px}
.bloco-A3 .a3-crono{margin:10px 0 6px}
/* B0: base da análise — tabela (cards ficam no B1) */
.bloco-B0 .b0-table{margin-top:8px}
.bloco-B0 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-B1 .stats{margin-top:8px}
.bloco-B1 .leg{margin-top:8px}
.bloco-B2 .comp-block{margin-top:10px}
.bloco-B2 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-B3 .b3-tab{margin-top:12px}
.bloco-B3 .b3-tab:first-of-type{margin-top:8px}
.bloco-B3 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-B0 .b0-cap,.bloco-B1 .b1-cap,.bloco-B2 .b2-cap,.bloco-B3 .b3-cap,
.bloco-C0 .c0-cap,.bloco-C0D .c0d-cap,.bloco-C0T .c0t-cap,.bloco-C0E .c0e-cap,.bloco-C1 .c1-cap,.bloco-C2 .c2-cap,.bloco-C3 .c3-cap,.bloco-C4 .c4-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-B0 .b0-cap-rule,.bloco-B1 .b1-cap-rule,.bloco-B2 .b2-cap-rule,.bloco-B3 .b3-cap-rule,
.bloco-C0 .c0-cap-rule,.bloco-C0D .c0d-cap-rule,.bloco-C0T .c0t-cap-rule,.bloco-C0E .c0e-cap-rule,.bloco-C1 .c1-cap-rule,.bloco-C2 .c2-cap-rule,.bloco-C3 .c3-cap-rule,.bloco-C4 .c4-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-C0T .reco-clientes,.bloco-C3 .reco-clientes,.bloco-C4 .reco-clientes{margin-top:8px}
.bloco-C0T p.txt.muted,.bloco-C3 p.txt.muted,.bloco-C4 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido{margin:16px 0 0;text-align:center}
.bloco-C4 .c4-hibrido__cap{margin:0 0 6px;font-size:15px;line-height:1.25;font-weight:800;color:var(--title-safe,var(--ink,#1f2733))}
.bloco-C4 .c4-hibrido__rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 10px;width:min(200px,50%)}
.bloco-C4 .c4-cenarios-wrap{margin:12px 0;padding:10px;border:1px solid #d9dee7;border-radius:9px;background:#f8fafc;break-inside:avoid}
.bloco-C4 .c4-cenarios__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;color:var(--ink,#1f2733);font-size:10px}
.bloco-C4 .c4-cenarios__top span{font-size:7px;color:var(--muted,#5a6473);font-weight:700;text-transform:uppercase;letter-spacing:.35px}
.bloco-C4 .c4-cenarios{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.bloco-C4 .c4-cenario{padding:8px;border:1px solid #d9dee7;border-radius:7px;background:#fff;text-align:left}
.bloco-C4 .c4-cenario--provavel{border:2px solid var(--gold,#c6a23a);background:#fffdf5}
.bloco-C4 .c4-cenario__nome{font-size:9px;font-weight:800;color:var(--ink,#1f2733);text-transform:uppercase;letter-spacing:.25px}
.bloco-C4 .c4-cenario__valor{margin-top:4px;font-size:14px;font-weight:850;color:var(--brand,var(--navy,#15223f))}
.bloco-C4 .c4-cenario__valor span{font-size:7px;font-weight:600;color:var(--muted,#5a6473)}
.bloco-C4 .c4-cenario__base,.bloco-C4 .c4-cenario__nota{margin-top:3px;font-size:7px;line-height:1.3;color:var(--muted,#5a6473)}
.bloco-C4 .c4-aviso{margin-top:8px;padding-top:7px;border-top:1px solid #d9dee7;font-size:7.5px;line-height:1.35;color:var(--muted,#5a6473);text-align:left}
.bloco-C0N .c0n-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C0N .c0n-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-C0N .c0n-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:10px 0}
.bloco-C0N .c0n-card{padding:8px;border:1px solid #d9dee7;border-radius:7px;background:#fff;text-align:left}
.bloco-C0N .c0n-card__k{font-size:8px;font-weight:800;color:var(--muted,#5a6473);text-transform:uppercase;letter-spacing:.25px}
.bloco-C0N .c0n-card__v{margin-top:4px;font-size:14px;font-weight:850;color:var(--brand,var(--navy,#15223f))}
.bloco-C0N .c0n-card__n{margin-top:3px;font-size:7px;color:var(--muted,#5a6473)}
.bloco-C0N .c0n-flag{margin:10px 0;padding:9px 10px;border-radius:8px;font-size:8.5px;line-height:1.45;text-align:left;break-inside:avoid}
.bloco-C0N .c0n-flag--alerta{border:1.5px solid #c2410c;background:#fff7ed;color:#7c2d12}
.bloco-C0N .c0n-flag--atencao{border:1px solid var(--gold,#c6a23a);background:#fffdf5;color:var(--ink,#1f2733)}
.bloco-C0N .c0n-flag--sem_base{border:1px solid #d9dee7;background:#f8fafc;color:var(--muted,#5a6473)}
.bloco-C4 .c4-metodo{margin:12px 0;padding:10px;border:1px solid #d9dee7;border-radius:9px;background:#fff;text-align:left;break-inside:avoid}
.bloco-C4 .c4-metodo__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;color:var(--ink,#1f2733);font-size:10px}
.bloco-C4 .c4-metodo__top span{font-size:7px;color:var(--muted,#5a6473);font-weight:700;text-transform:uppercase;letter-spacing:.35px}
.bloco-C4 .c4-metodo__item{margin-top:8px}
.bloco-C4 .c4-metodo__k{font-size:8px;font-weight:800;color:var(--muted,#5a6473);text-transform:uppercase;letter-spacing:.25px;margin-bottom:3px}
.bloco-C4 .c4-metodo__v{font-size:8.5px;line-height:1.45;color:var(--ink,#1f2733)}
.bloco-C4 .c4-metodo__tab{font-size:8px}
.bloco-C4 .c4-metodo__falta{margin-top:10px;padding:9px 10px;border:1.5px solid var(--gold,#c6a23a);border-radius:8px;background:#fffdf5;font-size:8.5px;line-height:1.45;color:var(--ink,#1f2733)}
.bloco-C4 .c4-metodo__lei{margin-top:10px;padding-top:7px;border-top:1px solid #d9dee7}
.bloco-C4 .c4-metodo__lei ul{margin:0;padding-left:14px}
.bloco-C4 .c4-metodo__lei li{font-size:7.5px;line-height:1.4;color:var(--muted,#5a6473);margin-bottom:3px}
.bloco-C2 .c2-aglut,.bloco-C4 .c4-hibrido .c2-aglut{margin:8px 0 0;text-align:center}
.bloco-C2 .c2-fatias-tit,.bloco-C4 .c4-hibrido .c2-fatias-tit{margin:0 0 6px;text-align:left}
.bloco-C2 .c2-legenda,.bloco-C4 .c4-hibrido .c2-legenda{margin:8px 0 0;font-size:9.5px;text-align:left}
.bloco-B3 .b3-sub{margin:14px 0 6px;font-size:13px;line-height:1.25;text-align:center;font-weight:800;color:var(--ink,#1f2733)}
.bloco-B2 .b2-aglut{margin:18px 0 0;text-align:center}
.bloco-B2 .b2-aglut__cap,.bloco-C2 .c2-aglut__cap,.bloco-C4 .c4-hibrido .c2-aglut__cap{margin:0 0 6px;font-size:15px;line-height:1.25;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-B2 .b2-aglut__rule,.bloco-C2 .c2-aglut__rule,.bloco-C4 .c4-hibrido .c2-aglut__rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 10px;width:min(200px,50%)}
.bloco-B2 .b2-aglut__sub,.bloco-C2 .c2-aglut__sub,.bloco-C4 .c4-hibrido .c2-aglut__sub{margin:0 0 10px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473);text-align:center}
.bloco-B2 .b2-aglut .comp-block{text-align:left}
.bloco-C0 .bate-wrap{margin-top:6px}
.bloco-C0D p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C0D .muted{color:var(--muted,#5a6473);font-size:9px}
.bloco-C0E .enq-card{margin:10px 0 0;padding:10px 12px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd}
.bloco-C0E .enq-card--duvida{border-color:#e6c84a;background:#fffceb}
.bloco-C0E .enq-card__top{display:flex;justify-content:flex-end;margin:0 0 4px;min-height:0}
.bloco-C0E .enq-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;max-width:100%}
.bloco-C0E .enq-badge--duvida{color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a}
.bloco-C0E .enq-badge--com-redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-C0E .enq-badge--sem-redutor{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-C0E .enq-badge--classificado{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-C0E .enq-flag{margin-top:8px}
.bloco-C0E p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C1 .c1-trans{margin-top:12px}
.bloco-C1 .c1-trans:first-of-type{margin-top:8px}
.bloco-C1 .trow-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.bloco-C1 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C2 .c2-pack,.bloco-C4 .c4-hibrido .c2-pack{margin-top:12px;text-align:left}
.bloco-C2 .c2-pack:first-of-type,.bloco-C4 .c4-hibrido .c2-pack:first-of-type{margin-top:4px}
.bloco-C2 .c2-cenario,.bloco-C4 .c4-hibrido .c2-cenario{margin:14px 0 0;padding:10px 12px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd;text-align:left}
.bloco-C2 .c2-cenario__top,.bloco-C4 .c4-hibrido .c2-cenario__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px;flex-wrap:wrap}
.bloco-C2 .c2-cenario__t,.bloco-C4 .c4-hibrido .c2-cenario__t{font-size:11px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-C2 .c2-cenario__badge,.bloco-C4 .c4-hibrido .c2-cenario__badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;white-space:nowrap}
.bloco-C2 .c2-cenario__hint,.bloco-C4 .c4-hibrido .c2-cenario__hint{margin:0 0 6px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-C2 .c2-cenario .c2-pack,.bloco-C4 .c4-hibrido .c2-cenario .c2-pack{margin-top:10px}
.bloco-C2 .c2-cenario .c2-pack:first-of-type,.bloco-C4 .c4-hibrido .c2-cenario .c2-pack:first-of-type{margin-top:4px}
.bloco-C2 .c2-aglut .c2-cenario,.bloco-C2 .c2-aglut .c2-pack,.bloco-C4 .c4-hibrido .c2-aglut .c2-cenario,.bloco-C4 .c4-hibrido .c2-aglut .c2-pack{text-align:left}
.bloco-C2 .c2-cenario--aglut,.bloco-C4 .c4-hibrido .c2-cenario--aglut{border-color:#c6a23a;background:#fffdf6}
.bloco-C2 .c2-cenario__badge--aglut,.bloco-C4 .c4-hibrido .c2-cenario__badge--aglut{color:#fff;background:var(--gold,#c6a23a);border-color:var(--gold,#c6a23a)}
.bloco-C2 .c2-mix-passos,.bloco-C4 .c4-hibrido .c2-mix-passos{margin:6px 0 10px;padding:8px 10px;border:1px solid #e8e4d4;border-radius:6px;background:#fff}
.bloco-C2 .c2-mix-passos__tit,.bloco-C4 .c4-hibrido .c2-mix-passos__tit{font-size:9px;font-weight:800;color:var(--muted,#5a6473);margin:0 0 8px;text-transform:uppercase;letter-spacing:.25px}
.bloco-C2 .c2-mix-passo,.bloco-C4 .c4-hibrido .c2-mix-passo{margin:0 0 8px;padding:0 0 8px;border-bottom:1px solid #f0ebe0}
.bloco-C2 .c2-mix-passo:last-child,.bloco-C4 .c4-hibrido .c2-mix-passo:last-child{margin-bottom:0;padding-bottom:0;border-bottom:0}
.bloco-C2 .c2-mix-passo__top,.bloco-C4 .c4-hibrido .c2-mix-passo__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 3px}
.bloco-C2 .c2-mix-passo__lado,.bloco-C4 .c4-hibrido .c2-mix-passo__lado{font-size:10px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-C2 .c2-mix-passo__cen,.bloco-C4 .c4-hibrido .c2-mix-passo__cen{display:inline-block;margin-left:4px;font-size:7px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;border-radius:3px;padding:1px 5px;vertical-align:middle;line-height:1.2}
.bloco-C2 .c2-mix-passo__badge,.bloco-C4 .c4-hibrido .c2-mix-passo__badge{flex:0 0 auto;display:inline-block;font-size:7.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;white-space:nowrap}
.bloco-C2 .c2-mix-passo__badge--redutor,.bloco-C4 .c4-hibrido .c2-mix-passo__badge--redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-C2 .c2-mix-passo__badge--cheio,.bloco-C4 .c4-hibrido .c2-mix-passo__badge--cheio{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-C2 .c2-mix-passo__badge--zero,.bloco-C4 .c4-hibrido .c2-mix-passo__badge--zero{color:#5a6473;background:#eef1f4;border:1px solid #c4ccd6}
.bloco-C2 .c2-mix-passo__nums,.bloco-C4 .c4-hibrido .c2-mix-passo__nums{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;font-size:10px;line-height:1.35;margin:0 0 2px}
.bloco-C2 .c2-mix-passo__fat,.bloco-C4 .c4-hibrido .c2-mix-passo__fat{font-weight:800;font-variant-numeric:tabular-nums;color:var(--ink,#1f2733)}
.bloco-C2 .c2-mix-passo__pct,.bloco-C4 .c4-hibrido .c2-mix-passo__pct{font-size:9px;font-weight:600;color:var(--muted,#5a6473)}
.bloco-C2 .c2-mix-passo__nome,.bloco-C4 .c4-hibrido .c2-mix-passo__nome{font-size:9px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C2 p.txt.muted,.bloco-C4 .c4-hibrido p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C4 .c4-hibrido p.txt,.bloco-C4 .c4-hibrido .leg{text-align:left}
/* Preview no hub (screen): folha acompanha o iframe — evita scroll lateral; PDF/print mantém A4 */
@media screen{
  html,body{margin:0;overflow-x:hidden}
  .page,.page--flow{width:100%!important;max-width:100%!important;min-height:0}
}
`;

/** Junta blocos do .body com <hr> entre cada seção. */
function joinCorpoComSeparadores(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) out.push('<hr class="doc-v2-sep" />');
    out.push(parts[i]);
  }
  return out.join('\n');
}

const HUB_EXTRA_CSS = `
/* Preview hub = papel do PDF (tinta fixa, sem tokens do tema escuro) */
.rt-doc--v2,.rt-doc--v2 .body{color:#1f2733!important}
.rt-doc .bloco-A2 .sec-h,.rt-doc .bloco-A3 .sec-h{display:flex;align-items:center;gap:8px;margin:14px 0 8px}
.rt-doc .bloco-A2 .sec-h .bar,.rt-doc .bloco-A3 .sec-h .bar{width:4px;height:14px;background:var(--gold);border-radius:2px}
.rt-doc .bloco-A2 .sec-h h2,.rt-doc .bloco-A3 .sec-h h2{font-size:12px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;margin:0;color:#1f2733!important}
.rt-doc .bloco-A2 .apres{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 10px;border:1px solid #e6e8ec;border-radius:8px;padding:12px 14px;background:#f6f7f9}
.rt-doc .bloco-A2 .apres .wide{grid-column:1/-1}
.rt-doc .bloco-A2 .apres .a2-lbl{display:block;font-size:8px;letter-spacing:.4px;text-transform:uppercase;font-weight:800;color:#9aa4b2;margin-bottom:2px}
.rt-doc .bloco-A2 .apres b{font-size:12px;color:#1f2733!important;font-weight:700}
.rt-doc .bloco-A2 .a2-ativs{margin-top:2px}
.rt-doc .bloco-A2 .a2-ativ-list{margin:0;padding:0 0 0 14px;list-style:disc}
.rt-doc .bloco-A2 .a2-ativ-list li{font-size:10.5px;font-weight:700;color:#1f2733!important;margin:0 0 2px;line-height:1.35}
.rt-doc .bloco-A2 .a2-ativ-list .a2-cod,.rt-doc .bloco-A2 .a2-ativ-list .a2-nome{font-size:10.5px;font-weight:700;color:#1f2733!important}
.rt-doc .bloco-A2 .a2-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:3px;padding:1px 5px;vertical-align:middle;margin:0 0 0 4px;line-height:1.2;white-space:nowrap}
.rt-doc .bloco-A2 .a2-badge--pri{color:#fff;background:var(--gold,#c6a23a);border:1px solid var(--gold,#c6a23a)}
.rt-doc .bloco-A2 .a2-badge--anexo{color:var(--gold,#c6a23a);background:#fff;border:1px solid var(--gold,#c6a23a)}
.rt-doc .bloco-A2 .a2-badge--fator-r{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.rt-doc .bloco-A2 .a2-badge--regime{color:#fff;background:var(--brand,var(--surface,var(--navy,#15223f)));border:1px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 4px 2px 0}
.rt-doc .bloco-A1{margin-bottom:4px}
.rt-doc .bloco-A1 .title{font-size:22px;font-weight:800;line-height:1.15;margin:4px 0 8px;color:#1f2733!important}
.rt-doc .bloco-A1 .title em{font-style:normal;color:#1f2733!important}
.rt-doc .bloco-A1 .lead{font-size:12px;line-height:1.55;color:#5a6473!important;margin:0 0 4px;max-width:720px}
.rt-doc .bloco-A1 .lead b{color:#1f2733!important}
.rt-doc .bloco-A3 .txt{font-size:11px;line-height:1.5;color:#1f2733!important;margin:0 0 10px}
.rt-doc .bloco-A3 .txt b{font-weight:700;color:#1f2733!important}
.rt-doc .bloco-A3 .tl{border:1px solid #e6e8ec;border-radius:8px;padding:12px 14px;background:#f6f7f9;margin:0}
.rt-doc .bloco-A3 .steps{display:flex;align-items:flex-start;gap:0;flex-wrap:nowrap}
.rt-doc .bloco-A3 .step{flex:1;text-align:center;position:relative;padding:0 4px;border:none;background:transparent}
.rt-doc .bloco-A3 .step:not(:last-child):after{content:"";position:absolute;top:5px;left:50%;width:100%;height:2px;background:var(--gold);opacity:.4}
.rt-doc .bloco-A3 .step .dot{width:11px;height:11px;border-radius:50%;background:#fff;border:3px solid var(--gold);margin:0 auto 6px;position:relative;z-index:2}
.rt-doc .bloco-A3 .step.full .dot{background:var(--gold)}
.rt-doc .bloco-A3 .step .yr{font-size:12px;font-weight:800;color:#1f2733!important}
.rt-doc .bloco-A3 .step .lb{font-size:9px;color:#5a6473!important;line-height:1.25;margin-top:2px}
`;

function listarBlocos() {
  return Object.values(REGISTRO).map((b) => ({ ...b.META }));
}

function idsAtivos(opts) {
  if (opts.blocos && opts.blocos.length) {
    return opts.blocos.map((id) => String(id).trim().toUpperCase()).filter(Boolean);
  }
  return (blocosAtivos || ['H1']).map((id) => String(id).trim().toUpperCase());
}

/**
 * @param {object} opts
 */
async function montarHtml(opts = {}) {
  const tenantSlug = String(opts.tenantSlug || '').trim().toLowerCase();
  if (!tenantSlug) throw new Error('tenantSlug obrigatório');

  const ids = idsAtivos(opts);
  const tema = await resolverTema(tenantSlug, opts.temaOverride);
  const ctx = { ...(opts.ctx || {}), tema, tenantSlug };

  const headers = [];
  const bodies = [];
  for (const id of ids) {
    const bloco = REGISTRO[id];
    if (!bloco) throw new Error(`Bloco desconhecido: ${id}. Disponíveis: ${Object.keys(REGISTRO).join(', ')}`);
    const html = bloco.render(ctx);
    if (BLOCOS_HEADER.has(id)) headers.push(html);
    else bodies.push(html);
  }

  const corpo = joinCorpoComSeparadores(bodies);
  const page = `<div class="page doc-compact page--flow">${headers.join('\n')}<div class="body">${corpo}</div></div>`;

  if (opts.hubFragment) {
    return `<style>${cssVarsDoTema(tema)}${DOC_V2_CSS}${HUB_EXTRA_CSS}</style>${page}`;
  }

  const titulo = ctx.empresaNome
    ? `Reforma Tributária — ${esc(ctx.empresaNome)}`
    : 'Reforma Tributária';
  const css = await cssDocumentoV2(tema, tenantSlug);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${titulo}</title><style>${css}${DOC_V2_CSS}</style></head><body>${page}</body></html>`;
}

async function montarPdf(opts = {}) {
  const html = await montarHtml({ ...opts, hubFragment: false });
  const pdf = await docPdf.htmlToPdf(html);
  const tema = await resolverTema(opts.tenantSlug, opts.temaOverride);
  return { html, pdf, temaFonte: tema._fonte };
}

module.exports = {
  REGISTRO,
  listarBlocos,
  idsAtivos,
  montarHtml,
  montarPdf,
};
