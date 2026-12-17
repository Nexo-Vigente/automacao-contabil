// /**
//  * Bloco C1 — O que muda (hoje → depois, com R$)
//  * Uma ilustração só (total da guia ou maior fatia) — detalhe fica na simulação.
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'C1',
//   titulo: 'O que muda',
//   descricao: 'Uma ilustração HOJE → DEPOIS (CBS/IBS)',
// };
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function ficaLabel(comp) {
//   const ipi = Number(comp?.ipi) || 0;
//   return ipi > 0 ? 'IRPJ+CSLL+CPP+IPI' : 'IRPJ+CSLL+CPP';
// }
//
// /**
//  * Preferência: 1º total da guia; senão maior DAS entre fatias.
//  */
// function escolherIlustracao(data) {
//   const totais = data?.totaisGuia || [];
//   if (totais.length) {
//     const t = totais[0];
//     const mes = t.mesLabel ? ` · ${t.mesLabel}` : '';
//     return {
//       titulo: `DAS total da guia (${t.anexosLabel})${mes} · ${fBRL2(t.receitaTotal)}`,
//       comp: t.comp,
//       decomp: t.decomp,
//       cenario: !!t.cenario || !t.guiaBlend,
//     };
//   }
//   const items = (data?.items || []).filter((it) => (Number(it.das) || 0) > 0);
//   if (!items.length) return null;
//   const it = items.reduce((m, x) => ((Number(x.das) || 0) > (Number(m.das) || 0) ? x : m), items[0]);
//   const anx = it.cenario ? `${it.anexo} (cenário)` : it.anexo;
//   const mes = it.mesLabel ? ` · ${it.mesLabel}` : '';
//   return {
//     titulo: `Anexo ${anx}${mes} · ${fBRL2(it.receita)}`,
//     comp: it.comp,
//     decomp: it.decomp,
//     cenario: !!it.cenario,
//   };
// }
//
// function transBlocoHtml({ titulo, comp, decomp }) {
//   const c = comp || {};
//   const d = decomp || {};
//   const cbs = Number(d.viraCbs) || 0;
//   const ibs = Number(d.viraIbs) || 0;
//   const fica = Number(d.permanece) || 0;
//   const ipi = Number(d.ipi) || 0;
//   const total = Number(c.total) || (cbs + ibs + fica);
//   const f = fBRL2;
//   const ficaTxt = ficaLabel(c);
//
//   return `<div class="c1-trans">
//     <div class="sec-h"><div class="bar"></div><h2>${esc(titulo)}</h2></div>
//     <div class="trans">
//       <div class="tlabel">HOJE você recolhe (tudo dentro do DAS)</div>
//       <div class="trow trow-4">
//         <div class="tcell"><span>PIS + COFINS</span><b>${f(cbs)}</b></div>
//         <div class="tcell"><span>ICMS + ISS</span><b>${f(ibs)}</b></div>
//         <div class="tcell"><span>${esc(ficaTxt)}</span><b>${f(fica)}</b></div>
//         <div class="tcell tot"><span>TOTAL</span><b>${f(total)}</b></div>
//       </div>
//       <div class="tarrow">▼&nbsp;&nbsp;com a reforma, vira&nbsp;&nbsp;▼</div>
//       <div class="tlabel gold">DEPOIS DA REFORMA</div>
//       <div class="trow trow-4">
//         <div class="tcell new"><span>CBS</span><i>← PIS + COFINS</i><b>${f(cbs)}</b></div>
//         <div class="tcell new"><span>IBS</span><i>← ICMS + ISS</i><b>${f(ibs)}</b></div>
//         <div class="tcell"><span>${esc(ficaTxt)}</span><i>não muda nesta partilha</i><b>${f(fica)}</b></div>
//         <div class="tcell tot"><span>TOTAL</span><b>${f(total)}</b></div>
//       </div>
//     </div>
//     <div class="leg">CBS ← PIS/COFINS · IBS ← ICMS/ISS.${ipi > 0 ? ' IPI permanece.' : ''} Ilustração única — detalhe por anexo na simulação.</div>
//   </div>`;
// }
//
// /**
//  * @param {{ composicaoDas?: object }} ctx
//  */
// function render(ctx = {}) {
//   const data = ctx.composicaoDas;
//   const pick = escolherIlustracao(data);
//
//   if (!pick) {
//     return `<div class="bloco bloco-C1" data-bloco="C1">
//   <div class="sec">
//     <div class="c1-cap">O que muda</div>
//     <hr class="c1-cap-rule">
//     <p class="txt muted">Sem partilha do DAS para montar a transição.</p>
//   </div>
// </div>`;
//   }
//
//   const nota = pick.cenario
//     ? '<div class="leg">Cenário ilustrativo — alternativas <b>não somam</b>.</div>'
//     : '';
//
//   return `<div class="bloco bloco-C1" data-bloco="C1">
//   <div class="sec">
//     <div class="c1-cap">O que muda</div>
//     <hr class="c1-cap-rule">
//     ${transBlocoHtml(pick)}
//     ${nota}
//   </div>
// </div>`;
// }
//
// module.exports = { META, render, escolherIlustracao };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — implementação executada pelo documento 3.001
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const META = {
  id: 'C1',
  titulo: 'O que muda',
  descricao: 'Uma ilustração HOJE → DEPOIS com a partilha auditável do B2',
  regimes: ['simples'],
};

function esc(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function brlCentavos(centavos) {
  return ((Number(centavos) || 0) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function competenciaLabel(valor) {
  const s = String(valor || '').replace(/\D/g, '');
  return /^\d{6}$/.test(s) ? `${s.slice(4, 6)}/${s.slice(0, 4)}` : String(valor || '');
}

function css() {
  return `
.bloco-C1 .c1-cap{text-align:center;font-size:15px;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));margin:0 auto 5px}
.bloco-C1 .c1-cap-rule{width:155px;margin:0 auto 12px;border:0;border-top:1.5px solid var(--highlight,var(--gold))}
.bloco-C1 .c1-trans{break-inside:avoid}
.bloco-C1 .sec-h{display:flex;align-items:center;gap:8px;margin:0 0 7px}
.bloco-C1 .sec-h .bar{width:4px;height:14px;background:var(--highlight,var(--gold));border-radius:2px}
.bloco-C1 .sec-h h2{font-size:10px;font-weight:800;letter-spacing:.45px;text-transform:uppercase;margin:0;color:var(--title-safe,var(--ink,#1f2733))}
.bloco-C1 .trans{border:1px solid var(--line,#e1e5eb);border-radius:7px;padding:7px 8px;background:var(--surface-soft,#fbfcfd)}
.bloco-C1 .tlabel{font-size:8px;font-weight:800;letter-spacing:.55px;color:var(--muted,#5a6473);text-transform:uppercase;margin:0 0 4px}
.bloco-C1 .tlabel.gold{color:var(--highlight,var(--gold));margin-top:2px}
.bloco-C1 .trow{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.bloco-C1 .tcell{border:1px solid var(--line,#e1e5eb);border-radius:5px;background:var(--paper,#fff);padding:5px;text-align:center;min-width:0}
.bloco-C1 .tcell span,.bloco-C1 .tcell b,.bloco-C1 .tcell i{display:block}
.bloco-C1 .tcell span{font-size:7.5px;font-weight:800;color:var(--muted,#5a6473);overflow-wrap:anywhere}
.bloco-C1 .tcell b{font-size:9px;line-height:1.25;margin-top:2px;color:var(--ink,#1f2733)}
.bloco-C1 .tcell i{font-size:6.7px;line-height:1.2;font-style:normal;color:#8a94a3;margin-top:1px}
.bloco-C1 .tcell.new{background:var(--highlight-soft,#fff8e8);border-color:var(--highlight,var(--gold))}
.bloco-C1 .tcell.new span{color:var(--highlight-text,#8a6d1f)}
.bloco-C1 .tcell.tot{background:var(--surface,var(--navy));border-color:var(--surface,var(--navy))}
.bloco-C1 .tcell.tot span,.bloco-C1 .tcell.tot b{color:var(--on-surface,#fff)}
.bloco-C1 .tarrow{text-align:center;font-size:7.5px;font-weight:800;color:var(--highlight,var(--gold));letter-spacing:.5px;margin:3px 0 2px}
.bloco-C1 .leg{font-size:7.5px;line-height:1.35;color:var(--muted,#5a6473);margin-top:4px}
.bloco-C1 .c1-empty{font-size:9px;color:var(--muted,#5a6473);text-align:center;margin:0}
.bloco-C1 .c1-faixa-h{margin:12px 0 6px}
`.trim();
}

function tituloFaixa(texto) {
  return `<div class="sec-h c1-faixa-h"><div class="bar"></div><h2>${esc(texto)}</h2></div>`;
}

function corpo(dado) {
  if (!dado?.calculavel) {
    return '<p class="c1-empty">Sem partilha auditável do DAS para montar a transição.</p>';
  }
  const permaneceLabel = dado.temIpi ? 'IRPJ + CSLL + CPP + IPI' : 'IRPJ + CSLL + CPP';
  const titulo = `DAS total da guia (${dado.anexosLabel || 'anexo não identificado'})${dado.competencia ? ` · ${competenciaLabel(dado.competencia)}` : ''} · ${brlCentavos(dado.receitaCentavos)}`;
  const f = brlCentavos;
  const notaCenario = dado.cenario
    ? ' Cenário ilustrativo: cada alternativa é uma guia completa e as alternativas não se somam.'
    : '';
  return `<div class="c1-trans">
      <div class="sec-h"><div class="bar"></div><h2>${esc(titulo)}</h2></div>
      <div class="trans">
        <div class="tlabel">HOJE você recolhe (tudo dentro do DAS)</div>
        <div class="trow">
          <div class="tcell"><span>PIS + COFINS</span><b>${f(dado.cbsCentavos)}</b></div>
          <div class="tcell"><span>ICMS + ISS</span><b>${f(dado.ibsCentavos)}</b></div>
          <div class="tcell"><span>${esc(permaneceLabel)}</span><b>${f(dado.permaneceCentavos)}</b></div>
          <div class="tcell tot"><span>TOTAL</span><b>${f(dado.totalCentavos)}</b></div>
        </div>
        <div class="tarrow">▼&nbsp;&nbsp;com a reforma, vira&nbsp;&nbsp;▼</div>
        <div class="tlabel gold">DEPOIS DA REFORMA</div>
        <div class="trow">
          <div class="tcell new"><span>CBS</span><i>← PIS + COFINS</i><b>${f(dado.cbsCentavos)}</b></div>
          <div class="tcell new"><span>IBS</span><i>← ICMS + ISS</i><b>${f(dado.ibsCentavos)}</b></div>
          <div class="tcell"><span>${esc(permaneceLabel)}</span><i>não muda nesta partilha</i><b>${f(dado.permaneceCentavos)}</b></div>
          <div class="tcell tot"><span>TOTAL</span><b>${f(dado.totalCentavos)}</b></div>
        </div>
      </div>
      <div class="leg">CBS ← PIS/COFINS · IBS ← ICMS/ISS.${dado.temIpi ? ' IPI permanece.' : ''} Mesma partilha referencial apresentada no B2; não substitui o extrato do PGDAS-D.${notaCenario}</div>
    </div>`;
}

function render(ctx = {}) {
  const dado = ctx.transicao;
  const cabeca = `<div class="rt3-bloco bloco-C1" data-bloco="C1"><div class="sec">
      <div class="rt3-cap c1-cap">O que muda</div><hr class="rt3-cap-rule c1-cap-rule">`;
  if (ctx.transicaoPessoaJuridica) {
    return cabeca
      + tituloFaixa('Pessoa jurídica') + corpo(ctx.transicaoPessoaJuridica)
      + '<div class="leg">A transição da pessoa jurídica parte do DAS recalculado no RBT12 somado.</div>'
      + '</div></div>';
  }
  if (!dado?.calculavel) {
    return cabeca + '<p class="c1-empty">Sem partilha auditável do DAS para montar a transição.</p></div></div>';
  }
  return cabeca + corpo(dado) + '</div></div>';
}

module.exports = { META, render, css, brlCentavos, competenciaLabel };
