/**
 * HTML da simulacao de honorarios da carteira (Consultor Fase 7).
 */
const docPdf = require('../modulos/cps/escritorio-documento-pdf.service');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fBRL = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fPct = (n) => `${String(Number(n) || 0).replace('.', ',')}%`;

async function montarHtml({ tenantSlug, titulo, honorarioMensal, impostoPct, linhas, totais, emitidoEm }) {
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const css = await docPdf.cssDocumento(tenantSlug);
  const branding = theme.nome || theme.marca || 'Escritorio';

  const rows = linhas.map((l) => `
    <tr>
      <td>${esc(l.nome)}</td>
      <td>${esc(l.regime)}</td>
      <td class="num">${fBRL(l.honorario)}</td>
      <td class="num">${fBRL(l.imposto)}</td>
      <td class="num"><b>${fBRL(l.liquido)}</b></td>
    </tr>`).join('');

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/>
<style>${css}
.sim-table{width:100%;border-collapse:collapse;font-size:11px;margin-top:12px}
.sim-table th,.sim-table td{border:1px solid #e2e8f0;padding:7px 8px;text-align:left}
.sim-table th{background:var(--surface,var(--navy));color:var(--on-surface,#fff);font-weight:600}
.sim-table td.num{text-align:right;white-space:nowrap}
.sim-kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}
.sim-kpi{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px}
.sim-kpi small{display:block;color:#64748b;font-size:10px;margin-bottom:4px}
.sim-kpi b{font-size:15px;color:var(--title-safe,var(--ink,#1f2733))}
.sim-note{font-size:11px;color:#64748b;margin-top:10px}
</style></head><body>
<div class="doc">
  <div class="head"><div class="brand"><b>${esc(branding)}</b></div>
    <div class="doc-title">${esc(titulo)}</div>
    <div class="doc-sub">Simulação de honorários — imposto estimado ${fPct(impostoPct)} sobre receita</div>
  </div>
  <div class="sim-kpis">
    <div class="sim-kpi"><small>Receita bruta mensal</small><b>${fBRL(totais.receita)}</b></div>
    <div class="sim-kpi"><small>Impostos estimados</small><b>${fBRL(totais.imposto)}</b></div>
    <div class="sim-kpi"><small>Receita liquida estimada</small><b>${fBRL(totais.liquido)}</b></div>
  </div>
  <table class="sim-table">
    <thead><tr>
      <th>Empresa</th><th>Regime</th><th>Honorario/mes</th><th>Imposto est.</th><th>Liquido est.</th>
    </tr></thead>
    <tbody>${rows}
    <tr style="background:#f1f5f9;font-weight:600">
      <td colspan="2">Total (${totais.qtd} clientes)</td>
      <td class="num">${fBRL(totais.receita)}</td>
      <td class="num">${fBRL(totais.imposto)}</td>
      <td class="num">${fBRL(totais.liquido)}</td>
    </tr></tbody>
  </table>
  <p class="sim-note">Honorário simulado: ${fBRL(honorarioMensal)} por cliente. Imposto ${fPct(impostoPct)} e referência Lucro Presumido (~16,3% da receita) — valores ilustrativos para planejamento comercial.</p>
  <p class="sim-note">Emitido em ${esc(new Date(emitidoEm).toLocaleString('pt-BR'))} pelo Consultor.</p>
</div></body></html>`;
}

module.exports = { montarHtml };
