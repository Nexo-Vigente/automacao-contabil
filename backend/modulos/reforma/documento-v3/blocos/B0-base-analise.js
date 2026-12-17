// /**
//  * Bloco B0 — RBT12 (tabela das 12 competências)
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'B0',
//   titulo: 'RBT12',
//   descricao: 'Tabela RBT12 (12 competências) — sem cards (resumo no B1)',
// };
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function cellSplit(v) {
//   return v == null ? '—' : fBRL2(v);
// }
//
// function capHtml() {
//   return `<div class="b0-cap">RBT12</div>
//     <hr class="b0-cap-rule">`;
// }
//
// /**
//  * @param {{ faturamento?: object }} ctx
//  */
// function render(ctx = {}) {
//   const fat = ctx.faturamento;
//   if (!fat || !Array.isArray(fat.meses) || !fat.meses.length) {
//     return `<div class="bloco bloco-B0" data-bloco="B0">
//   <div class="sec">
//     ${capHtml()}
//     <p class="txt muted">Sem competências com faturamento para montar a janela RBT12.</p>
//   </div>
// </div>`;
//   }
//
//   const split = !!fat.temSplitTipo;
//   const pa = fat.pa ? String(fat.pa) : '';
//   const rows = fat.meses.map((m, i) => {
//     const zebra = i % 2 === 1 ? ' class="zebra"' : '';
//     const cur = pa && String(m.competencia) === pa ? ' class="cur"' : zebra;
//     const colsSplit = split
//       ? `<td class="r">${cellSplit(m.servico)}</td><td class="r">${cellSplit(m.comercio)}</td>`
//       : '';
//     return `<tr${cur}><td>${esc(m.label || m.competencia)}</td>${colsSplit}<td class="r">${fBRL2(m.valor)}</td></tr>`;
//   }).join('');
//
//   const thSplit = split ? '<th class="r">Serviço</th><th class="r">Comércio</th>' : '';
//   const totSplit = split
//     ? `<td class="r">${fBRL2(fat.totalServico || 0)}</td><td class="r">${fBRL2(fat.totalComercio || 0)}</td>`
//     : '';
//   const leg = split
//     ? '<div class="leg">Serviço = NFS-e · Comércio = NF-e/NFC-e.</div>'
//     : '';
//
//   return `<div class="bloco bloco-B0" data-bloco="B0">
//   <div class="sec">
//     ${capHtml()}
//     <div class="satable-wrap b0-table">
//       <table class="satable">
//         <thead><tr><th>Competência</th>${thSplit}<th class="r">Total</th></tr></thead>
//         <tbody>
//           ${rows}
//           <tr class="band"><td>Total RBT12</td>${totSplit}<td class="r">${fBRL2(fat.faturamento12m)}</td></tr>
//         </tbody>
//       </table>
//     </div>
//     ${leg}
//   </div>
// </div>`;
// }
//
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — RBT12 documental da camada fiscal canônica
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'B0',
  titulo: 'RBT12',
  descricao: 'Receita bruta documental das 12 competências da janela fiscal',
};

function fBRL(centavos) {
  return (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function labelCompetencia(competencia) {
  const valor = String(competencia || '');
  return /^\d{6}$/.test(valor) ? valor.slice(4, 6) + '/' + valor.slice(0, 4) : valor;
}

function render(ctx = {}) {
  const fat = ctx.rbt12;
  if (!fat || !Array.isArray(fat.meses) || fat.meses.length !== 12) {
    throw new Error('DOCUMENTO_V3_B0_RBT12_AUSENTE');
  }
  const split = !!fat.temSplitTipo;
  const outros = !!fat.temOutros;
  const estab = !!fat.temEstabelecimentos;
  if (estab && (!Number.isInteger(fat.totalMatrizCentavos) || !Number.isInteger(fat.totalFilialCentavos))) {
    throw new Error('DOCUMENTO_V3_B0_ESTABELECIMENTOS_AUSENTES');
  }
  const linhas = fat.meses.map(function (mes, indice) {
    const classe = String(mes.competencia) === String(fat.pa)
      ? ' class="cur"' : (indice % 2 === 1 ? ' class="zebra"' : '');
    const colunas = (split
      ? '<td class="r">' + fBRL(mes.servicoCentavos) + '</td>'
        + '<td class="r">' + fBRL(mes.comercioCentavos) + '</td>' : '')
      + (outros ? '<td class="r">' + fBRL(mes.outrosCentavos) + '</td>' : '')
      + (estab ? '<td class="r">' + fBRL(mes.matrizCentavos) + '</td>'
        + '<td class="r">' + fBRL(mes.filialCentavos) + '</td>' : '');
    const total = estab ? mes.matrizCentavos + mes.filialCentavos : mes.totalCentavos;
    return '<tr' + classe + '><td>' + esc(labelCompetencia(mes.competencia)) + '</td>'
      + colunas + '<td class="r">' + fBRL(total) + '</td></tr>';
  }).join('');
  const cabecalho = (split ? '<th class="r">Serviço</th><th class="r">Comércio</th>' : '')
    + (outros ? '<th class="r">Não classificado</th>' : '')
    + (estab ? '<th class="r">Matriz</th><th class="r">Filial</th>' : '');
  const totais = (split ? '<td class="r">' + fBRL(fat.totalServicoCentavos) + '</td>'
    + '<td class="r">' + fBRL(fat.totalComercioCentavos) + '</td>' : '')
    + (outros ? '<td class="r">' + fBRL(fat.totalOutrosCentavos) + '</td>' : '')
    + (estab ? '<td class="r">' + fBRL(fat.totalMatrizCentavos) + '</td>'
      + '<td class="r">' + fBRL(fat.totalFilialCentavos) + '</td>' : '');
  const totalGeral = estab
    ? fat.totalMatrizCentavos + fat.totalFilialCentavos
    : fat.totalCentavos;
  const legenda = (split ? 'Serviço = NFS-e · Comércio = NF-e/NFC-e.' : '')
    + (outros ? (split ? ' ' : '') + 'Não classificado permanece separado até haver prova documental.' : '')
    + (estab ? (split || outros ? ' ' : '')
      + 'Matriz e filial são estabelecimentos da mesma pessoa jurídica; o total soma os dois.' : '');
  const alerta = fat.documentosSemValor
    ? '<div class="b0-alerta">Há ' + fat.documentosSemValor
      + ' nota(s) sem valor conhecido; elas não foram somadas ao RBT12.</div>' : '';
  // A mesma competência e receita do B1; nunca derivar o PA da data de impressão.
  const atual = ctx.situacaoAtual;
  if (estab && atual && Number.isFinite(atual.faturamentoMesCentavos)
    && (!Number.isFinite(atual.faturamentoMesMatrizCentavos)
      || !Number.isFinite(atual.faturamentoMesFilialCentavos))) {
    throw new Error('DOCUMENTO_V3_B0_PA_ESTABELECIMENTOS_AUSENTES');
  }
  const paValores = atual && Number.isFinite(atual.faturamentoMesCentavos)
    ? (estab
      ? '<td class="r">' + fBRL(atual.faturamentoMesMatrizCentavos) + '</td>'
        + '<td class="r">' + fBRL(atual.faturamentoMesFilialCentavos) + '</td>'
        + '<td class="r">' + fBRL(atual.faturamentoMesMatrizCentavos
          + atual.faturamentoMesFilialCentavos) + '</td>'
      : '<td class="r">' + fBRL(atual.faturamentoMesCentavos) + '</td>')
    : '';
  const faturamentoMes = paValores
    ? '<tbody class="b0-mes"><tr class="b0-faturamento-mes"><td colspan="'
      + (1 + (split ? 2 : 0) + (outros ? 1 : 0)) + '">'
      + esc(labelCompetencia(atual.competencia)) + ' — Faturamento do mês'
      + '<small>Competência da análise · Não integra o total RBT12 acima</small></td>'
      + paValores + '</tr></tbody>'
    : '';
  return '<div class="rt3-bloco bloco-B0" data-bloco="B0"><div class="sec">'
    + '<div class="rt3-cap b0-cap">RBT12</div><hr class="rt3-cap-rule b0-cap-rule">'
    + '<div class="satable-wrap b0-table"><table class="satable">'
    + '<thead><tr><th>Competência</th>' + cabecalho + '<th class="r">Total</th></tr></thead>'
    + '<tbody>' + linhas + '<tr class="band"><td>Total RBT12</td>' + totais
    + '<td class="r">' + fBRL(totalGeral) + '</td></tr></tbody>'
    + faturamentoMes + '</table></div>'
    + (legenda ? '<div class="leg">' + legenda + '</div>' : '') + alerta + '</div></div>';
}

function css() {
  return [
    '.bloco-B0 .b0-table{margin-top:8px}',
    '.rt3-doc .bloco-B0 .satable .b0-faturamento-mes td{background:color-mix(in srgb,var(--highlight,var(--gold)) 16%,white);color:var(--ink,#1f2733);border-top:3px solid var(--highlight,var(--gold));border-bottom:0;padding-top:9px;padding-bottom:9px;font-weight:800}',
    '.rt3-doc .bloco-B0 .b0-faturamento-mes td:first-child{border-left:4px solid var(--highlight,var(--gold))}',
    '.rt3-doc .bloco-B0 .b0-faturamento-mes small{display:block;font-size:7.5px;font-weight:400;margin-top:3px;white-space:normal}',
    '.bloco-B0 .b0-alerta{margin-top:7px;padding:6px 8px;border:1px solid #d9dee7;border-radius:6px;background:#f8fafc;color:#5a6473;font-size:7.5px}',
  ].join('\n');
}

module.exports = { META, render, css, labelCompetencia };
