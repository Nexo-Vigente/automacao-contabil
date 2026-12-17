/**
 * Bloco B2 — Composição do DAS
 * Fatias por anexo + totais da guia quando há junção.
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'B2',
  titulo: 'Composição do DAS',
  descricao: 'Partilha IRPJ/CSLL/PIS/COFINS/CPP/ICMS/ISS — o que vira CBS/IBS',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function tabelaCompHtml(comp) {
  if (!comp) return '';
  const cells = [
    ['IRPJ', comp.irpj, 0],
    ['CSLL', comp.csll, 0],
    ['COFINS', comp.cofins, 1],
    ['PIS', comp.pis, 1],
    ['INSS/CPP', comp.cpp, 0],
    ['ICMS', comp.icms, 1],
    ['ISS', comp.iss, 1],
    ...(Number(comp.ipi) > 0 ? [['IPI', comp.ipi, 0]] : []),
  ];
  const ths = cells.map(([lbl]) => `<th>${esc(lbl)}</th>`).join('') + '<th class="tot">TOTAL</th>';
  const tds = cells.map(([, val, gold]) => `<td class="${gold ? 'rf' : ''}">${fBRL2(val)}</td>`).join('')
    + `<td class="tot">${fBRL2(comp.total)}</td>`;
  return `<div class="comp-table">
    <table class="satable satable--comp">
      <thead><tr>${ths}</tr></thead>
      <tbody><tr>${tds}</tr></tbody>
    </table>
  </div>`;
}

function tituloItem(it) {
  const anx = it.cenario ? `${esc(it.anexo)} (cenário)` : esc(it.anexo);
  const mes = it.mesLabel ? ` · ${esc(it.mesLabel)}` : '';
  return `Composição do DAS — Anexo ${anx} · ${fBRL2(it.receita)}${mes}`;
}

function tituloTotal(t) {
  const mes = t.mesLabel ? ` · ${esc(t.mesLabel)}` : '';
  return `Composição do DAS total (guia) — ${esc(t.anexosLabel)} · ${fBRL2(t.receitaTotal)}${mes}`;
}

/**
 * @param {{ composicaoDas?: object }} ctx
 */
function render(ctx = {}) {
  const data = ctx.composicaoDas;
  const items = data?.items || [];
  const totais = data?.totaisGuia || [];

  if (!items.length) {
    return `<div class="bloco bloco-B2" data-bloco="B2">
  <div class="sec">
    <div class="b2-cap">Composição do DAS</div>
    <hr class="b2-cap-rule">
    <p class="txt muted">Sem DAS calculável neste período.</p>
  </div>
</div>`;
  }

  const blocos = items.map((it, i) => {
    const leg = i === items.length - 1 && !totais.length
      ? '<div class="leg">Destaque = vira IBS/CBS. IRPJ/CSLL/CPP ficam.</div>'
      : '';
    return `<div class="comp-block">
      <div class="comp-block__t">${tituloItem(it)}</div>
      ${tabelaCompHtml(it.comp)}
      ${leg}
    </div>`;
  }).join('\n');

  const blocosTotais = totais.map((t, i) => {
    const leg = i === totais.length - 1
      ? '<div class="leg">Destaque = vira IBS/CBS. IRPJ/CSLL/CPP ficam.</div>'
      : '';
    return `<div class="comp-block comp-block--total">
      <div class="comp-block__t">${tituloTotal(t)}</div>
      ${tabelaCompHtml(t.comp)}
      ${leg}
    </div>`;
  }).join('\n');

  let nota = '';
  if (totais.some((t) => !t.guiaBlend) || data.multiCenario) {
    nota = '<div class="leg">Cenários de serviço = alternativas — <b>não some</b>.</div>';
  }

  const blocoAglut = totais.length
    ? `<div class="b2-aglut">
    <div class="b2-aglut__cap">Totais da guia (aglutinado)</div>
    <hr class="b2-aglut__rule">
    <p class="b2-aglut__sub">Soma das fatias desta guia · cenários de serviço = alternativas</p>
    ${blocosTotais}
  </div>`
    : '';

  return `<div class="bloco bloco-B2" data-bloco="B2">
  <div class="sec">
    <div class="b2-cap">Composição do DAS</div>
    <hr class="b2-cap-rule">
    ${blocos}
    ${blocoAglut}
    ${nota}
  </div>
</div>`;
}

module.exports = { META, render };
