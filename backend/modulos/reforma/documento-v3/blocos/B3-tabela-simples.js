// /**
//  * Bloco B3 — Tabela do Simples (faixas)
//  */
// 'use strict';
// 
// const { esc } = require('../tema');
// 
// const META = {
//   id: 'B3',
//   titulo: 'Tabela do Simples',
//   descricao: 'Faixas do anexo (RBT12) com faixa atual marcada — por anexo/cenário',
// };
// 
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
// 
// function fPct(n) {
//   return `${String(Number(n) || 0).replace('.', ',')}%`;
// }
// 
// function brAliq(s) {
//   const n = Number(String(s || '').replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
//   return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// }
// 
// function brDeduzir(s) {
//   const n = Number(String(s || '').replace(/\./g, '').replace(',', '.')) || 0;
//   if (!n) return '—';
//   return n.toLocaleString('pt-BR');
// }
// 
// function tabelaHtml(tab) {
//   const rows = (tab.faixas || []).map((f) => {
//     const cur = f.atual ? ' class="cur"' : '';
//     return `<tr${cur}><td>${f.faixa}ª${f.atual ? ' ◂' : ''}</td><td>${esc(f.ate)}</td><td class="r">${brAliq(f.aliq)}%</td><td class="r">${brDeduzir(f.deduzir)}</td></tr>`;
//   }).join('');
// 
//   const tituloExtra = tab.cenario ? ' (cenário)' : '';
//   const nome = tab.nome ? ` · ${esc(tab.nome)}` : '';
//   const dasLinha = tab.dasCenario != null
//     ? `<div class="leg">DAS simulado: <b>${fBRL2(tab.dasCenario)}</b> (alíq. ${fPct(tab.aliqCenario)} sobre ${fBRL2(tab.receitaCenario)}).</div>`
//     : '';
// 
//   return `<div class="b3-tab">
//     <div class="b3-sub">Anexo ${esc(tab.anexo)}${tituloExtra}${nome}</div>
//     <div class="satable-wrap"><table class="satable">
//       <thead><tr><th>Faixa</th><th>RBT12 até</th><th class="r">Alíquota</th><th class="r">Parcela a deduzir</th></tr></thead>
//       <tbody>${rows}</tbody>
//     </table></div>
//     ${dasLinha}
//   </div>`;
// }
// 
// /**
//  * @param {{ tabelasSimples?: object }} ctx
//  */
// function render(ctx = {}) {
//   const data = ctx.tabelasSimples;
//   const tabelas = data?.tabelas || [];
// 
//   if (!tabelas.length) {
//     return `<div class="bloco bloco-B3" data-bloco="B3">
//   <div class="sec">
//     <div class="b3-cap">Tabela do Simples</div>
//     <hr class="b3-cap-rule">
//     <p class="txt muted">Sem anexo com faturamento para montar a tabela.</p>
//   </div>
// </div>`;
//   }
// 
//   const nota = data.multiCenario
//     ? '<div class="leg">Cenários = alternativas — <b>não some</b> as tabelas.</div>'
//     : '';
// 
//   return `<div class="bloco bloco-B3" data-bloco="B3">
//   <div class="sec">
//     <div class="b3-cap">Tabela do Simples</div>
//     <hr class="b3-cap-rule">
//     ${tabelas.map(tabelaHtml).join('\n')}
//     ${nota}
//   </div>
// </div>`;
// }
// 
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — faixas oficiais locais ligadas às parcelas já fechadas pelo B1
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'B3',
  titulo: 'Tabela do Simples',
  descricao: 'Faixas do Anexo com a situação atual derivada do mesmo RBT12 do B1',
  regimes: ['simples'],
};

function fBRL(centavos) {
  return (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function fPct(valor) {
  return `${Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}%`;
}

function labelCompetencia(competencia) {
  const valor = String(competencia || '');
  return /^\d{6}$/.test(valor) ? `${valor.slice(4, 6)}/${valor.slice(0, 4)}` : valor;
}

function tabelaHtml(tabela, competencia, rbt12Centavos) {
  const linhas = tabela.faixas.map((faixa) => '<tr' + (faixa.atual ? ' class="cur"' : '') + '>'
    + '<td>' + faixa.faixa + 'ª' + (faixa.atual ? ' ◂' : '') + '</td>'
    + '<td>' + esc(faixa.ate) + '</td><td class="r">' + fPct(faixa.aliquotaNominal) + '</td>'
    + '<td class="r">' + (faixa.deducaoCentavos ? fBRL(faixa.deducaoCentavos) : '—') + '</td></tr>').join('');
  return '<div class="b3-tab"><div class="b3-sub">Anexo ' + esc(tabela.anexo)
    + (tabela.cenario ? ' (cenário)' : '') + (tabela.nome ? ' · ' + esc(tabela.nome) : '') + '</div>'
    + '<div class="satable-wrap"><table class="satable"><thead><tr><th>Faixa</th><th>RBT12 até</th>'
    + '<th class="r">Alíquota</th><th class="r">Parcela a deduzir</th></tr></thead><tbody>'
    + linhas + '</tbody></table></div><div class="leg">Situação atual: RBT12 <b>' + fBRL(rbt12Centavos)
    + '</b> · faixa <b>' + tabela.faixaAtual + 'ª</b> · alíquota efetiva <b>' + fPct(tabela.aliquotaEfetiva)
    + '</b> · DAS <b>' + fBRL(tabela.dasCentavos) + '</b> sobre ' + fBRL(tabela.receitaCentavos)
    + ' em ' + esc(competencia) + '.</div></div>';
}

function tituloFaixa(texto) {
  return '<div class="sec-h b3-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function corpo(data) {
  if (!data) throw new Error('DOCUMENTO_V3_B3_TABELAS_AUSENTES');
  if (!data.calculavel || !data.tabelas.length) {
    return '<p class="txt muted">Sem anexo com faturamento para montar a tabela: '
      + esc(data.motivo || 'base ausente') + '.</p>';
  }
  const competencia = labelCompetencia(data.competencia);
  return data.tabelas.map((tabela) => tabelaHtml(tabela, competencia, data.rbt12Centavos)).join('')
    + (data.multiCenario ? '<div class="leg b3-leg">Cenários = alternativas — <b>não some</b> as tabelas nem os valores de DAS.</div>' : '');
}

function render(ctx = {}) {
  const data = ctx.tabelasSimples;
  if (!data) throw new Error('DOCUMENTO_V3_B3_TABELAS_AUSENTES');
  const cabeca = '<div class="rt3-bloco bloco-B3" data-bloco="B3"><div class="sec">'
    + '<div class="rt3-cap b3-cap">Tabela do Simples</div><hr class="rt3-cap-rule b3-cap-rule">';
  if (ctx.tabelasSimplesFilial && ctx.tabelasSimplesPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpo(data)
      + tituloFaixa('Filial') + corpo(ctx.tabelasSimplesFilial)
      + tituloFaixa('Pessoa jurídica') + corpo(ctx.tabelasSimplesPessoaJuridica)
      + '<div class="leg b3-leg">A faixa da pessoa jurídica é a do RBT12 somado, não a de cada estabelecimento isolado.</div>'
      + '</div></div>';
  }
  return cabeca + corpo(data) + '</div></div>';
}

function css() {
  return [
    '.bloco-B3 .b3-tab{margin-top:12px}',
    '.bloco-B3 .b3-tab:first-of-type{margin-top:8px}',
    '.bloco-B3 .b3-sub{margin:14px 0 6px;font-size:13px;line-height:1.25;text-align:center;font-weight:800;color:var(--title-safe,var(--ink,#1f2733))}',
    '.bloco-B3 .b3-leg{margin-top:8px}',
    '.bloco-B3 .b3-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-B3 .b3-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-B3 .b3-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
  ].join('\n');
}

module.exports = { META, render, css };
