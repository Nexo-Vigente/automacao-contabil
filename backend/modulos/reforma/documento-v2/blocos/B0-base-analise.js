/**
 * Bloco B0 — RBT12 (tabela das 12 competências)
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'B0',
  titulo: 'RBT12',
  descricao: 'Tabela RBT12 (12 competências) — sem cards (resumo no B1)',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function cellSplit(v) {
  return v == null ? '—' : fBRL2(v);
}

function capHtml() {
  return `<div class="b0-cap">RBT12</div>
    <hr class="b0-cap-rule">`;
}

/**
 * @param {{ faturamento?: object }} ctx
 */
function render(ctx = {}) {
  const fat = ctx.faturamento;
  if (!fat || !Array.isArray(fat.meses) || !fat.meses.length) {
    return `<div class="bloco bloco-B0" data-bloco="B0">
  <div class="sec">
    ${capHtml()}
    <p class="txt muted">Sem competências com faturamento para montar a janela RBT12.</p>
  </div>
</div>`;
  }

  const split = !!fat.temSplitTipo;
  const pa = fat.pa ? String(fat.pa) : '';
  const rows = fat.meses.map((m, i) => {
    const zebra = i % 2 === 1 ? ' class="zebra"' : '';
    const cur = pa && String(m.competencia) === pa ? ' class="cur"' : zebra;
    const colsSplit = split
      ? `<td class="r">${cellSplit(m.servico)}</td><td class="r">${cellSplit(m.comercio)}</td>`
      : '';
    return `<tr${cur}><td>${esc(m.label || m.competencia)}</td>${colsSplit}<td class="r">${fBRL2(m.valor)}</td></tr>`;
  }).join('');

  const thSplit = split ? '<th class="r">Serviço</th><th class="r">Comércio</th>' : '';
  const totSplit = split
    ? `<td class="r">${fBRL2(fat.totalServico || 0)}</td><td class="r">${fBRL2(fat.totalComercio || 0)}</td>`
    : '';
  const leg = split
    ? '<div class="leg">Serviço = NFS-e · Comércio = NF-e/NFC-e.</div>'
    : '';

  return `<div class="bloco bloco-B0" data-bloco="B0">
  <div class="sec">
    ${capHtml()}
    <div class="satable-wrap b0-table">
      <table class="satable">
        <thead><tr><th>Competência</th>${thSplit}<th class="r">Total</th></tr></thead>
        <tbody>
          ${rows}
          <tr class="band"><td>Total RBT12</td>${totSplit}<td class="r">${fBRL2(fat.faturamento12m)}</td></tr>
        </tbody>
      </table>
    </div>
    ${leg}
  </div>
</div>`;
}

module.exports = { META, render };
