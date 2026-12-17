/**
 * Bloco B3 — Tabela do Simples (faixas)
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'B3',
  titulo: 'Tabela do Simples',
  descricao: 'Faixas do anexo (RBT12) com faixa atual marcada — por anexo/cenário',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fPct(n) {
  return `${String(Number(n) || 0).replace('.', ',')}%`;
}

function brAliq(s) {
  const n = Number(String(s || '').replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function brDeduzir(s) {
  const n = Number(String(s || '').replace(/\./g, '').replace(',', '.')) || 0;
  if (!n) return '—';
  return n.toLocaleString('pt-BR');
}

function tabelaHtml(tab) {
  const rows = (tab.faixas || []).map((f) => {
    const cur = f.atual ? ' class="cur"' : '';
    return `<tr${cur}><td>${f.faixa}ª${f.atual ? ' ◂' : ''}</td><td>${esc(f.ate)}</td><td class="r">${brAliq(f.aliq)}%</td><td class="r">${brDeduzir(f.deduzir)}</td></tr>`;
  }).join('');

  const tituloExtra = tab.cenario ? ' (cenário)' : '';
  const nome = tab.nome ? ` · ${esc(tab.nome)}` : '';
  const dasLinha = tab.dasCenario != null
    ? `<div class="leg">DAS simulado: <b>${fBRL2(tab.dasCenario)}</b> (alíq. ${fPct(tab.aliqCenario)} sobre ${fBRL2(tab.receitaCenario)}).</div>`
    : '';

  return `<div class="b3-tab">
    <div class="b3-sub">Anexo ${esc(tab.anexo)}${tituloExtra}${nome}</div>
    <div class="satable-wrap"><table class="satable">
      <thead><tr><th>Faixa</th><th>RBT12 até</th><th class="r">Alíquota</th><th class="r">Parcela a deduzir</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${dasLinha}
  </div>`;
}

/**
 * @param {{ tabelasSimples?: object }} ctx
 */
function render(ctx = {}) {
  const data = ctx.tabelasSimples;
  const tabelas = data?.tabelas || [];

  if (!tabelas.length) {
    return `<div class="bloco bloco-B3" data-bloco="B3">
  <div class="sec">
    <div class="b3-cap">Tabela do Simples</div>
    <hr class="b3-cap-rule">
    <p class="txt muted">Sem anexo com faturamento para montar a tabela.</p>
  </div>
</div>`;
  }

  const nota = data.multiCenario
    ? '<div class="leg">Cenários = alternativas — <b>não some</b> as tabelas.</div>'
    : '';

  return `<div class="bloco bloco-B3" data-bloco="B3">
  <div class="sec">
    <div class="b3-cap">Tabela do Simples</div>
    <hr class="b3-cap-rule">
    ${tabelas.map(tabelaHtml).join('\n')}
    ${nota}
  </div>
</div>`;
}

module.exports = { META, render };
