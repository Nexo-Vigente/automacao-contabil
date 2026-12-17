// /**
//  * Bloco B2 — Composição do DAS
//  * Fatias por anexo + totais da guia quando há junção.
//  */
// 'use strict';
// 
// const { esc } = require('../tema');
// 
// const META = {
//   id: 'B2',
//   titulo: 'Composição do DAS',
//   descricao: 'Partilha IRPJ/CSLL/PIS/COFINS/CPP/ICMS/ISS — o que vira CBS/IBS',
// };
// 
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
// 
// function tabelaCompHtml(comp) {
//   if (!comp) return '';
//   const cells = [
//     ['IRPJ', comp.irpj, 0],
//     ['CSLL', comp.csll, 0],
//     ['COFINS', comp.cofins, 1],
//     ['PIS', comp.pis, 1],
//     ['INSS/CPP', comp.cpp, 0],
//     ['ICMS', comp.icms, 1],
//     ['ISS', comp.iss, 1],
//     ...(Number(comp.ipi) > 0 ? [['IPI', comp.ipi, 0]] : []),
//   ];
//   const ths = cells.map(([lbl]) => `<th>${esc(lbl)}</th>`).join('') + '<th class="tot">TOTAL</th>';
//   const tds = cells.map(([, val, gold]) => `<td class="${gold ? 'rf' : ''}">${fBRL2(val)}</td>`).join('')
//     + `<td class="tot">${fBRL2(comp.total)}</td>`;
//   return `<div class="comp-table">
//     <table class="satable satable--comp">
//       <thead><tr>${ths}</tr></thead>
//       <tbody><tr>${tds}</tr></tbody>
//     </table>
//   </div>`;
// }
// 
// function tituloItem(it) {
//   const anx = it.cenario ? `${esc(it.anexo)} (cenário)` : esc(it.anexo);
//   const mes = it.mesLabel ? ` · ${esc(it.mesLabel)}` : '';
//   return `Composição do DAS — Anexo ${anx} · ${fBRL2(it.receita)}${mes}`;
// }
// 
// function tituloTotal(t) {
//   const mes = t.mesLabel ? ` · ${esc(t.mesLabel)}` : '';
//   return `Composição do DAS total (guia) — ${esc(t.anexosLabel)} · ${fBRL2(t.receitaTotal)}${mes}`;
// }
// 
// /**
//  * @param {{ composicaoDas?: object }} ctx
//  */
// function render(ctx = {}) {
//   const data = ctx.composicaoDas;
//   const items = data?.items || [];
//   const totais = data?.totaisGuia || [];
// 
//   if (!items.length) {
//     return `<div class="bloco bloco-B2" data-bloco="B2">
//   <div class="sec">
//     <div class="b2-cap">Composição do DAS</div>
//     <hr class="b2-cap-rule">
//     <p class="txt muted">Sem DAS calculável neste período.</p>
//   </div>
// </div>`;
//   }
// 
//   const blocos = items.map((it, i) => {
//     const leg = i === items.length - 1 && !totais.length
//       ? '<div class="leg">Destaque = vira IBS/CBS. IRPJ/CSLL/CPP ficam.</div>'
//       : '';
//     return `<div class="comp-block">
//       <div class="comp-block__t">${tituloItem(it)}</div>
//       ${tabelaCompHtml(it.comp)}
//       ${leg}
//     </div>`;
//   }).join('\n');
// 
//   const blocosTotais = totais.map((t, i) => {
//     const leg = i === totais.length - 1
//       ? '<div class="leg">Destaque = vira IBS/CBS. IRPJ/CSLL/CPP ficam.</div>'
//       : '';
//     return `<div class="comp-block comp-block--total">
//       <div class="comp-block__t">${tituloTotal(t)}</div>
//       ${tabelaCompHtml(t.comp)}
//       ${leg}
//     </div>`;
//   }).join('\n');
// 
//   let nota = '';
//   if (totais.some((t) => !t.guiaBlend) || data.multiCenario) {
//     nota = '<div class="leg">Cenários de serviço = alternativas — <b>não some</b>.</div>';
//   }
// 
//   const blocoAglut = totais.length
//     ? `<div class="b2-aglut">
//     <div class="b2-aglut__cap">Totais da guia (aglutinado)</div>
//     <hr class="b2-aglut__rule">
//     <p class="b2-aglut__sub">Soma das fatias desta guia · cenários de serviço = alternativas</p>
//     ${blocosTotais}
//   </div>`
//     : '';
// 
//   return `<div class="bloco bloco-B2" data-bloco="B2">
//   <div class="sec">
//     <div class="b2-cap">Composição do DAS</div>
//     <hr class="b2-cap-rule">
//     ${blocos}
//     ${blocoAglut}
//     ${nota}
//   </div>
// </div>`;
// }
// 
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — DAS do B1 conservado em centavos; partilha com precisão declarada
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');
const { CHAVES } = require('../composicao-das-v3');

const META = {
  id: 'B2',
  titulo: 'Composição do DAS',
  descricao: 'Partilha referencial do DAS calculado no B1, sem perder centavos',
  regimes: ['simples'],
};

const ROTULOS = Object.freeze({ irpj: 'IRPJ', csll: 'CSLL', cofins: 'COFINS', pis: 'PIS',
  cpp: 'INSS/CPP', icms: 'ICMS', iss: 'ISS', ipi: 'IPI' });

function fBRL(centavos) {
  return (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function labelCompetencia(competencia) {
  const valor = String(competencia || '');
  return /^\d{6}$/.test(valor) ? `${valor.slice(4, 6)}/${valor.slice(0, 4)}` : valor;
}

function tabela(valores, totalCentavos) {
  const chaves = CHAVES.filter((chave) => chave !== 'ipi' || valores.ipi > 0);
  return '<div class="comp-table"><table class="satable satable--comp"><thead><tr>'
    + chaves.map((chave) => '<th>' + ROTULOS[chave] + '</th>').join('')
    + '<th class="tot">TOTAL</th></tr></thead><tbody><tr>'
    + chaves.map((chave) => '<td class="' + (['cofins', 'pis', 'icms', 'iss'].includes(chave) ? 'rf' : '')
      + '">' + fBRL(valores[chave]) + '</td>').join('')
    + '<td class="tot">' + fBRL(totalCentavos) + '</td></tr></tbody></table></div>';
}

function tabelaFaixas(data) {
  const base = require('../../../../data/regimes/simples_nacional_reparticao.json');
  const anexos = [...new Set(data.items.map(item => item.anexo))];
  return anexos.map(anexo => {
    const linhas = base.anexos[anexo];
    const chaves = CHAVES.filter(chave => linhas.some(linha => linha[chave] > 0));
    return '<div class="comp-block"><div class="comp-block__t">Repartição por faixa — Anexo ' + esc(anexo) + ' · % do DAS</div>'
      + '<div class="satable-wrap"><table class="satable"><thead><tr><th>Faixa</th>'
      + chaves.map(chave => '<th class="r">' + ROTULOS[chave] + '</th>').join('')
      + '</tr></thead><tbody>' + linhas.map(linha => {
        const atual = data.items.some(item => item.anexo === anexo && item.faixa === linha.faixa);
        return '<tr class="' + (atual ? 'cur' : '') + '"><td><b>' + linha.faixa + 'ª' + (atual ? ' ◂ atual' : '') + '</b></td>'
          + chaves.map(chave => '<td class="r">' + (linha[chave] ? Number(linha[chave]).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + '%' : '—') + '</td>').join('') + '</tr>';
      }).join('') + '</tbody></table></div></div>';
  }).join('') + '<div class="leg">Percentuais de repartição do DAS, não alíquotas sobre o faturamento. A faixa atual está destacada. ISS limitado a 5% da receita quando aplicável. Na 6ª faixa, ICMS/ISS não integram esta repartição.</div>';
}

function tituloFaixa(texto) {
  return '<div class="sec-h b2-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function corpo(data) {
  if (!data) throw new Error('DOCUMENTO_V3_B2_COMPOSICAO_AUSENTE');
  if (!data.calculavel) {
    return '<p class="txt muted">Sem DAS calculável neste período: ' + esc(data.motivo) + '.</p>';
  }
  const mes = labelCompetencia(data.competencia);
  const itens = data.items.map((item) => '<div class="comp-block"><div class="comp-block__t">'
    + 'Composição de referência — Anexo ' + esc(item.anexo) + (item.cenario ? ' (cenário)' : '')
    + ' · ' + item.faixa + 'ª faixa' + (item.issLimitado ? ' · ISS limitado a 5%' : '') + ' · ' + fBRL(item.receitaCentavos) + ' · ' + esc(mes) + '</div>'
    + tabela(item.valores, item.dasCentavos) + '</div>').join('');
  const totais = data.guias.length > 1 || data.guias.some((guia) => guia.parcelas.length > 1)
    ? '<div class="b2-aglut"><div class="b2-aglut__cap">Totais da guia (aglutinado)</div>'
      + '<hr class="b2-aglut__rule"><p class="b2-aglut__sub">Cada linha é uma alternativa completa; não some os cenários.</p>'
      + data.guias.map((guia) => '<div class="comp-block comp-block--total"><div class="comp-block__t">'
        + 'Composição do DAS total (guia) — ' + esc(guia.anexosLabel) + ' · '
        + fBRL(guia.receitaCentavos) + ' · ' + esc(mes)
        + '</div>' + tabela(guia.valores, guia.dasCentavos) + '</div>').join('') + '</div>'
    : '';
  return tabelaFaixas(data) + itens + totais;
}

function render(ctx = {}) {
  const data = ctx.composicaoDas;
  if (!data) throw new Error('DOCUMENTO_V3_B2_COMPOSICAO_AUSENTE');
  const cabeca = '<div class="rt3-bloco bloco-B2" data-bloco="B2"><div class="sec">'
    + '<div class="rt3-cap b2-cap">Composição do DAS</div><hr class="rt3-cap-rule b2-cap-rule">';
  const leitura = '<div class="leg b2-leg"><b>Leitura:</b> PIS/COFINS → CBS; ICMS/ISS → IBS; IRPJ/CSLL/CPP permanecem. '
    + '<b>Precisão:</b> repartição do anexo e da faixa atual aplicada ao DAS calculado; não substitui o extrato do PGDAS-D.</div>';
  if (ctx.composicaoDasFilial && ctx.composicaoDasPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpo(data)
      + tituloFaixa('Filial') + corpo(ctx.composicaoDasFilial)
      + tituloFaixa('Pessoa jurídica') + corpo(ctx.composicaoDasPessoaJuridica)
      + '<div class="leg b2-leg">Matriz e filial isoladas; a composição da pessoa jurídica usa o DAS do RBT12 somado, não a soma das duas partilhas.</div>'
      + leitura + '</div></div>';
  }
  return cabeca + corpo(data) + leitura + '</div></div>';
}

function css() {
  return [
    '.bloco-B2 .comp-block{margin-top:10px}',
    '.bloco-B2 .satable--comp{table-layout:fixed}',
    '.bloco-B2 .satable--comp th,.bloco-B2 .satable--comp td{text-align:right;white-space:nowrap}',
    '.bloco-B2 .satable--comp th:first-child,.bloco-B2 .satable--comp td:first-child{text-align:left}',
    '.bloco-B2 .satable--comp .rf{color:var(--brand,var(--surface,var(--navy,#15223f)));font-weight:800}',
    '.bloco-B2 .satable--comp .tot{font-weight:800}',
    '.bloco-B2 .b2-aglut{margin:18px 0 0;text-align:center}',
    '.bloco-B2 .b2-aglut__cap{margin:0 0 6px;font-size:15px;line-height:1.25;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}',
    '.bloco-B2 .b2-aglut__rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 10px;width:min(200px,50%)}',
    '.bloco-B2 .b2-aglut__sub{margin:0 0 10px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473);text-align:center}',
    '.bloco-B2 .b2-aglut .comp-block{text-align:left}',
    '.bloco-B2 .b2-leg{margin-top:8px}',
    '.bloco-B2 .b2-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-B2 .b2-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-B2 .b2-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
  ].join('\n');
}

module.exports = { META, render, css };
