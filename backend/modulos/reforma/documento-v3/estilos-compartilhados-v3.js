/**
 * Primitivos visuais compartilhados do documento 3.001.
 *
 * Régua: CSS efetivamente usado pela 2.001 (`documento.css` + `cssExtra()` do
 * serviço de documentos + compactação). Bloco novo usa estes contratos e
 * declara localmente apenas o que for exclusivo dele.
 */
'use strict';

const MAPA = Object.freeze({
  tipografia: Object.freeze(['title', 'lead', 'txt', 'muted', 'leg']),
  secao: Object.freeze(['sec', 'sec-h', 'bar', 'rt3-cap', 'rt3-cap-rule']),
  indicadores: Object.freeze(['stats', 'stat', 'k', 'v', 's']),
  tabela: Object.freeze(['satable-wrap', 'satable', 'satable--tom', 'r', 'cur', 'zebra', 'band']),
  composicao: Object.freeze(['comp-block', 'comp-block__t', 'comp-table']),
  recomendacao: Object.freeze(['reco-clientes', 'reco-clientes__t', 'reco-split', 'reco-painel']),
  estados: Object.freeze(['cred-ok', 'cred-no', 'cred-warn']),
});

function css() {
  return `
/* Tipografia e seção — régua 2.001 compacta. */
.rt3-doc .title{font-size:23px;font-weight:800;line-height:1.12;color:var(--title-safe,var(--ink,#1f2733));margin-bottom:7px}
.rt3-doc .lead{font-size:12px;color:var(--muted,#5a6473);line-height:1.55;max-width:640px}
.rt3-doc p.txt{font-size:11px;line-height:1.55;color:var(--ink,#1f2733);margin-bottom:9px;text-align:justify}
.rt3-doc p.txt b{color:var(--title-safe,var(--ink,#1f2733));font-weight:700}
.rt3-doc .muted{color:var(--muted,#5a6473)}
.rt3-doc .leg{margin-top:2px;font-size:7.5px;line-height:1.3;color:var(--muted,#5a6473)}
.rt3-doc .sec{margin:0}
.rt3-doc .sec-h{display:flex;align-items:center;gap:9px;margin-bottom:10px}
.rt3-doc .sec-h .bar{width:4px;height:16px;background:var(--highlight,var(--gold));border-radius:2px}
.rt3-doc .sec-h h2{font-size:12px;font-weight:800;letter-spacing:1.2px;color:var(--title-safe,var(--ink,#1f2733));text-transform:uppercase}
.rt3-doc .rt3-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.rt3-doc .rt3-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}

/* Indicadores. */
.rt3-doc .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:9px}
.rt3-doc .stats.stats3{grid-template-columns:repeat(3,1fr)}
.rt3-doc .stat{border:1px solid var(--line,#e6e8ec);border-radius:8px;padding:11px 12px;background:#fff}
.rt3-doc .stat .k{font-size:8.5px;letter-spacing:.5px;color:var(--muted,#5a6473);text-transform:uppercase;font-weight:700}
.rt3-doc .stat .v{font-size:16px;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));margin-top:4px;line-height:1}
.rt3-doc .stat .s{font-size:8.5px;color:var(--muted,#5a6473);margin-top:4px}

/* Tabelas — documento.css + cssExtra + doc-compact da 2.001. */
.rt3-doc .satable-wrap{border:1.5px solid #94a3b8;border-radius:7px;overflow:hidden;margin-top:2px}
.rt3-doc .satable{width:100%;border-collapse:collapse;font-size:8.5px;border:1.5px solid #94a3b8}
.rt3-doc .satable thead{display:table-header-group}
.rt3-doc .satable tr{page-break-inside:avoid;break-inside:avoid}
.rt3-doc .satable th{background:var(--surface,var(--navy));color:var(--on-surface,#fff);font-weight:700;padding:2px 6px;text-align:left;border-right:1px solid rgba(255,255,255,.22);border-bottom:1.5px solid var(--surface,var(--navy))}
.rt3-doc .satable th:last-child,.rt3-doc .satable td:last-child{border-right:none}
.rt3-doc .satable td{padding:2px 6px;border-right:1.5px solid #94a3b8;border-bottom:1.5px solid #94a3b8;color:var(--ink,#1f2733)}
.rt3-doc .satable tbody tr:nth-child(even) td,.rt3-doc .satable tr.zebra td{background:#eef2f7}
.rt3-doc .satable tr.cur td{background:#fff6df;font-weight:800;color:var(--title-safe,var(--ink,#1f2733))}
.rt3-doc .satable tr.band td{background:#e2e8f0;font-weight:800;border-bottom:none;border-top:1.5px solid #64748b}
.rt3-doc .satable .r{text-align:right;white-space:nowrap}
.rt3-doc .satable--tom{font-size:7px;border:none}
.rt3-doc .satable--tom td{border-right:1px solid #cbd5e1;border-bottom:1px solid #cbd5e1;vertical-align:middle;background:#fff}
.rt3-doc .satable--tom tbody tr:nth-child(even) td{background:#f8fafc}

/* Composição e painéis repetidos. */
.rt3-doc .comp-block{margin:8px 0 6px}
.rt3-doc .comp-block__t{font-size:9px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--title-safe,var(--ink,#1f2733));margin-bottom:4px}
.rt3-doc .comp-table{border:1.5px solid #94a3b8;border-radius:8px;overflow:hidden;background:#fff}
.rt3-doc .reco-clientes{margin:4px 0 10px;border:1.5px solid #94a3b8;border-radius:8px;overflow:hidden;background:#fff}
.rt3-doc .reco-clientes__t{background:var(--surface,var(--navy));color:var(--on-surface,#fff);font-size:9px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;padding:6px 10px}
.rt3-doc .reco-painel{border-top:1.5px solid #94a3b8}
.rt3-doc .reco-painel__h{font-size:8.5px;font-weight:800;text-transform:uppercase;padding:6px 8px;background:#e2e8f0;border-bottom:1.5px solid #94a3b8}

/* Estados reutilizados. */
.rt3-doc .cred-ok,.rt3-doc .cred-no,.rt3-doc .cred-warn{display:inline-block;font-size:7px;font-weight:800;border-radius:4px;padding:1px 5px;white-space:nowrap}
.rt3-doc .cred-ok{color:#166534;background:#dcfce7;border:1px solid #86efac}
.rt3-doc .cred-no{color:#fff;background:var(--brand,var(--surface,var(--navy,#15223f)));border:1px solid var(--brand,var(--surface,var(--navy,#15223f)))}
.rt3-doc .cred-warn{color:#92400e;background:#fef3c7;border:1px solid #fcd34d}
`.trim();
}

module.exports = { MAPA, css };
