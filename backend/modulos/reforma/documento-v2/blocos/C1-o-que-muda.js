/**
 * Bloco C1 — O que muda (hoje → depois, com R$)
 * Uma ilustração só (total da guia ou maior fatia) — detalhe fica na simulação.
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'C1',
  titulo: 'O que muda',
  descricao: 'Uma ilustração HOJE → DEPOIS (CBS/IBS)',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ficaLabel(comp) {
  const ipi = Number(comp?.ipi) || 0;
  return ipi > 0 ? 'IRPJ+CSLL+CPP+IPI' : 'IRPJ+CSLL+CPP';
}

/**
 * Preferência: 1º total da guia; senão maior DAS entre fatias.
 */
function escolherIlustracao(data) {
  const totais = data?.totaisGuia || [];
  if (totais.length) {
    const t = totais[0];
    const mes = t.mesLabel ? ` · ${t.mesLabel}` : '';
    return {
      titulo: `DAS total da guia (${t.anexosLabel})${mes} · ${fBRL2(t.receitaTotal)}`,
      comp: t.comp,
      decomp: t.decomp,
      cenario: !!t.cenario || !t.guiaBlend,
    };
  }
  const items = (data?.items || []).filter((it) => (Number(it.das) || 0) > 0);
  if (!items.length) return null;
  const it = items.reduce((m, x) => ((Number(x.das) || 0) > (Number(m.das) || 0) ? x : m), items[0]);
  const anx = it.cenario ? `${it.anexo} (cenário)` : it.anexo;
  const mes = it.mesLabel ? ` · ${it.mesLabel}` : '';
  return {
    titulo: `Anexo ${anx}${mes} · ${fBRL2(it.receita)}`,
    comp: it.comp,
    decomp: it.decomp,
    cenario: !!it.cenario,
  };
}

function transBlocoHtml({ titulo, comp, decomp }) {
  const c = comp || {};
  const d = decomp || {};
  const cbs = Number(d.viraCbs) || 0;
  const ibs = Number(d.viraIbs) || 0;
  const fica = Number(d.permanece) || 0;
  const ipi = Number(d.ipi) || 0;
  const total = Number(c.total) || (cbs + ibs + fica);
  const f = fBRL2;
  const ficaTxt = ficaLabel(c);

  return `<div class="c1-trans">
    <div class="sec-h"><div class="bar"></div><h2>${esc(titulo)}</h2></div>
    <div class="trans">
      <div class="tlabel">HOJE você recolhe (tudo dentro do DAS)</div>
      <div class="trow trow-4">
        <div class="tcell"><span>PIS + COFINS</span><b>${f(cbs)}</b></div>
        <div class="tcell"><span>ICMS + ISS</span><b>${f(ibs)}</b></div>
        <div class="tcell"><span>${esc(ficaTxt)}</span><b>${f(fica)}</b></div>
        <div class="tcell tot"><span>TOTAL</span><b>${f(total)}</b></div>
      </div>
      <div class="tarrow">▼&nbsp;&nbsp;com a reforma, vira&nbsp;&nbsp;▼</div>
      <div class="tlabel gold">DEPOIS DA REFORMA</div>
      <div class="trow trow-4">
        <div class="tcell new"><span>CBS</span><i>← PIS + COFINS</i><b>${f(cbs)}</b></div>
        <div class="tcell new"><span>IBS</span><i>← ICMS + ISS</i><b>${f(ibs)}</b></div>
        <div class="tcell"><span>${esc(ficaTxt)}</span><i>não muda nesta partilha</i><b>${f(fica)}</b></div>
        <div class="tcell tot"><span>TOTAL</span><b>${f(total)}</b></div>
      </div>
    </div>
    <div class="leg">CBS ← PIS/COFINS · IBS ← ICMS/ISS.${ipi > 0 ? ' IPI permanece.' : ''} Ilustração única — detalhe por anexo na simulação.</div>
  </div>`;
}

/**
 * @param {{ composicaoDas?: object }} ctx
 */
function render(ctx = {}) {
  const data = ctx.composicaoDas;
  const pick = escolherIlustracao(data);

  if (!pick) {
    return `<div class="bloco bloco-C1" data-bloco="C1">
  <div class="sec">
    <div class="c1-cap">O que muda</div>
    <hr class="c1-cap-rule">
    <p class="txt muted">Sem partilha do DAS para montar a transição.</p>
  </div>
</div>`;
  }

  const nota = pick.cenario
    ? '<div class="leg">Cenário ilustrativo — alternativas <b>não somam</b>.</div>'
    : '';

  return `<div class="bloco bloco-C1" data-bloco="C1">
  <div class="sec">
    <div class="c1-cap">O que muda</div>
    <hr class="c1-cap-rule">
    ${transBlocoHtml(pick)}
    ${nota}
  </div>
</div>`;
}

module.exports = { META, render, escolherIlustracao };
