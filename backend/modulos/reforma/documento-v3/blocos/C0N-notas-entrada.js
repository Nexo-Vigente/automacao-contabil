// ─────────────────────────────────────────────────────────────────────────────
// LEGADO V2 — CÓPIA INTEGRAL IMUTÁVEL
// Origem: documento-v2/blocos/C0N-notas-entrada.js
// Para recuperar a fonte, remova somente o prefixo `// ` de cada linha abaixo.
// Este trecho é referência de auditoria; não é executado nem atualizado.
// ─────────────────────────────────────────────────────────────────────────────
// /**
//  * Bloco C0N — Notas de entrada (acima da emissão/saídas).
//  * Espelha o RBT12 pelo lado das compras e mostra a razão entradas ÷ saídas.
//  * Dado vem de `creditoCompras.entradas` (agregado na mesma leitura do crédito, sem query nova).
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'C0N',
//   titulo: 'Notas de entrada',
//   descricao: 'Compras e serviços tomados na janela RBT12 + razão entradas ÷ saídas',
// };
//
// const LEG = 'Notas <b>tomadas</b> na mesma janela de 12 meses das saídas (empresa = destinatário). '
//   + 'Serve de base para a estimativa de crédito mais adiante: só fornecedores <b>fora do Simples</b> geram o crédito cheio.';
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function fRazao(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function labelCompetencia(comp) {
//   const s = String(comp || '').replace(/\D/g, '');
//   if (s.length !== 6) return esc(String(comp || '—'));
//   return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
// }
//
// /** Razão entradas ÷ saídas + veredito. Só há flag quando a razão passa de 1. */
// function avaliarRazao(entradas12m, saidas12m) {
//   const ent = Number(entradas12m) || 0;
//   const sai = Number(saidas12m) || 0;
//   if (sai <= 0) {
//     return {
//       razao: null,
//       nivel: 'sem_base',
//       texto: 'Sem faturamento registrado na janela — não é possível comparar entradas e saídas.',
//     };
//   }
//   const razao = Math.round((ent / sai) * 100) / 100;
//   if (razao > 1) {
//     return {
//       razao,
//       nivel: 'alerta',
//       texto: `As compras dos últimos 12 meses somam <b>R$ ${fBRL2(ent)}</b>, contra <b>R$ ${fBRL2(sai)}</b> `
//         + `de vendas registradas — <b>${fRazao(razao)} vezes mais</b>. Enquanto essa diferença existir, a estimativa `
//         + 'de crédito zera o IBS/CBS em todos os anos e a seção de crédito não é conclusiva. '
//         + 'Duas explicações possíveis: vendas do período ainda não registradas no sistema, ou formação de estoque/investimento na janela. '
//         + 'Confirme qual é o caso antes de usar os números de crédito.',
//     };
//   }
//   if (razao >= 0.8) {
//     return {
//       razao,
//       nivel: 'atencao',
//       texto: `As compras equivalem a <b>${fRazao(razao)}</b> das vendas na janela. Margem apertada: `
//         + 'o crédito tende a cobrir quase todo o IBS/CBS devido.',
//     };
//   }
//   return {
//     razao,
//     nivel: 'ok',
//     texto: `As compras equivalem a <b>${fRazao(razao)}</b> das vendas na janela.`,
//   };
// }
//
// function resumoHtml(entradas, saidas12m, aval) {
//   const fam = entradas.porFamilia || {};
//   const reg = entradas.porRegime || {};
//   const foraSimples = Number(reg.fora) || 0;
//   const simplesMei = (Number(reg.simples) || 0) + (Number(reg.mei) || 0);
//   const cards = [
//     ['Entradas (12 meses)', `R$ ${fBRL2(entradas.total12m)}`, `${entradas.notas} notas`],
//     ['Saídas (12 meses)', `R$ ${fBRL2(saidas12m)}`, 'mesma janela'],
//     ['Entradas ÷ saídas', aval.razao == null ? '—' : fRazao(aval.razao), aval.nivel === 'alerta' ? 'acima de 1,00' : 'proporção da janela'],
//   ].map(([k, v, n]) => `<div class="c0n-card">
//       <div class="c0n-card__k">${k}</div>
//       <div class="c0n-card__v">${v}</div>
//       <div class="c0n-card__n">${n}</div>
//     </div>`).join('');
//
//   const quebras = [
//     ['Compra / mercadoria', fam.compra?.valor, fam.compra?.notas],
//     ['Serviço tomado', fam.servico?.valor, fam.servico?.notas],
//     ['Fornecedor fora do Simples', foraSimples, null],
//     ['Fornecedor Simples / MEI', simplesMei, null],
//   ].filter(([, v]) => Number(v) > 0.005)
//     .map(([k, v, n]) => `<tr><td>${k}</td><td class="r">R$ ${fBRL2(v)}</td><td class="r">${n != null ? `${n} notas` : '—'}</td></tr>`)
//     .join('');
//
//   return `<div class="c0n-cards">${cards}</div>
//     ${quebras ? `<div class="satable-wrap"><table class="satable satable--tom">
//       <thead><tr><th>Composição das entradas</th><th class="r">Valor 12m</th><th class="r">Notas</th></tr></thead>
//       <tbody>${quebras}</tbody>
//     </table></div>` : ''}`;
// }
//
// function tabelaCompetenciasHtml(porCompetencia, mesesSaida) {
//   if (!porCompetencia?.length) return '';
//   const saidaPorComp = new Map(
//     (mesesSaida || []).map((m) => [String(m.competencia || '').replace(/\D/g, ''), Number(m.valor) || 0])
//   );
//   const rows = porCompetencia.map((c) => {
//     const sai = saidaPorComp.get(c.competencia);
//     const razao = sai > 0 ? Math.round((c.valor / sai) * 100) / 100 : null;
//     return `<tr>
//       <td>${labelCompetencia(c.competencia)}</td>
//       <td class="r">R$ ${fBRL2(c.valor)}</td>
//       <td class="r">${c.notas}</td>
//       <td class="r">${sai != null ? `R$ ${fBRL2(sai)}` : '—'}</td>
//       <td class="r">${razao == null ? '—' : fRazao(razao)}</td>
//     </tr>`;
//   }).join('');
//   return `<div class="satable-wrap"><table class="satable satable--tom">
//     <thead><tr>
//       <th>Competência</th><th class="r">Entradas</th><th class="r">Notas</th><th class="r">Saídas</th><th class="r">Ent. ÷ saí.</th>
//     </tr></thead>
//     <tbody>${rows}</tbody>
//   </table></div>`;
// }
//
// /**
//  * @param {{ creditoCompras?: object, faturamento?: object }} ctx
//  */
// function render(ctx = {}) {
//   const entradas = ctx.creditoCompras?.entradas;
//   const saidas12m = Number(ctx.faturamento?.faturamento12m) || 0;
//
//   if (!entradas || !entradas.notas) {
//     return `<div class="bloco bloco-C0N" data-bloco="C0N">
//   <div class="sec">
//     <div class="c0n-cap">Notas de entrada</div>
//     <hr class="c0n-cap-rule">
//     <p class="txt muted">Não encontramos notas tomadas (compra ou serviço tomado) na janela de 12 meses. Importe os XMLs no Faturamento para que a estimativa de crédito tenha base.</p>
//   </div>
// </div>`;
//   }
//
//   const aval = avaliarRazao(entradas.total12m, saidas12m);
//   const flag = aval.nivel === 'ok'
//     ? `<div class="leg">${aval.texto}</div>`
//     : `<div class="c0n-flag c0n-flag--${aval.nivel}">${aval.texto}</div>`;
//
//   return `<div class="bloco bloco-C0N" data-bloco="C0N">
//   <div class="sec">
//     <div class="c0n-cap">Notas de entrada</div>
//     <hr class="c0n-cap-rule">
//     <p class="txt">O que a empresa comprou nos mesmos 12 meses usados no faturamento.</p>
//     ${resumoHtml(entradas, saidas12m, aval)}
//     ${flag}
//     ${tabelaCompetenciasHtml(entradas.porCompetencia, ctx.faturamento?.meses)}
//     <div class="leg">${LEG}</div>
//   </div>
// </div>`;
// }
//
// module.exports = { META, render, avaliarRazao };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — implementação executada pelo documento 3.001
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'C0N',
  titulo: 'Notas de entrada',
  descricao: 'Entradas e saídas da janela fiscal canônica, sem estimativa de crédito',
};

function fBRL(valorCentavos) {
  return (Number(valorCentavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function fRazao(valor) {
  return Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function labelCompetencia(comp) {
  const s = String(comp || '').replace(/\D/g, '');
  return s.length === 6 ? s.slice(4, 6) + '/' + s.slice(0, 4) : esc(comp || '—');
}

function avaliarRazao(entradas, saidas) {
  const semValor = entradas.documentosSemValor + saidas.documentosSemValor;
  if (semValor) return {
    razao: null,
    nivel: 'base_incompleta',
    texto: 'A comparação não foi calculada porque ' + semValor + ' documento(s) não possuem valor conhecido.',
  };
  if (!saidas.notas || saidas.totalCentavos <= 0) return {
    razao: null,
    nivel: 'sem_base',
    texto: 'Sem saídas com valor registrado na janela — não é possível comparar entradas e saídas.',
  };
  const razao = Math.round((entradas.totalCentavos / saidas.totalCentavos) * 100) / 100;
  if (razao > 1) return {
    razao,
    nivel: 'alerta',
    texto: 'As entradas somam <b>R$ ' + fBRL(entradas.totalCentavos)
      + '</b>, contra <b>R$ ' + fBRL(saidas.totalCentavos)
      + '</b> de saídas — <b>' + fRazao(razao)
      + ' vezes mais</b>. Confirme se faltam vendas no sistema ou se houve formação de estoque/investimento.',
  };
  if (razao >= 0.8) return {
    razao,
    nivel: 'atencao',
    texto: 'As entradas equivalem a <b>' + fRazao(razao)
      + '</b> das saídas. A relação está próxima de 1,00 e merece conferência antes dos cálculos de crédito.',
  };
  return {
    razao,
    nivel: 'ok',
    texto: 'As entradas equivalem a <b>' + fRazao(razao) + '</b> das saídas na janela.',
  };
}

function cardsHtml(entradas, saidas, avaliacao) {
  const cards = [
    ['Entradas (12 meses)', 'R$ ' + fBRL(entradas.totalCentavos), entradas.notas + ' notas'],
    ['Saídas (12 meses)', 'R$ ' + fBRL(saidas.totalCentavos), 'mesma janela'],
    ['Entradas ÷ saídas', avaliacao.razao == null ? '—' : fRazao(avaliacao.razao), 'proporção da janela'],
  ];
  return '<div class="c0n-cards">' + cards.map(function (card) {
    return '<div class="c0n-card"><div class="c0n-card__k">' + card[0]
      + '</div><div class="c0n-card__v">' + card[1]
      + '</div><div class="c0n-card__n">' + card[2] + '</div></div>';
  }).join('') + '</div>';
}

function composicaoHtml(entradas) {
  const nomes = {
    mercadoria: 'Compra / mercadoria',
    servico: 'Serviço tomado',
    misto: 'Documento misto',
    indeterminado: 'Família não identificada',
  };
  const linhas = Object.entries(entradas.porFamilia || {})
    .filter(function (entrada) { return entrada[1].notas > 0; })
    .map(function (entrada) {
      const familia = entrada[0];
      const dado = entrada[1];
      return '<tr><td>' + nomes[familia] + '</td><td class="r">R$ ' + fBRL(dado.valorCentavos)
        + '</td><td class="r">' + dado.notas + ' notas</td></tr>';
    }).join('');
  if (!linhas) return '';
  return '<div class="satable-wrap"><table class="satable satable--tom">'
    + '<thead><tr><th>Composição das entradas</th><th class="r">Valor 12m</th>'
    + '<th class="r">Notas</th></tr></thead><tbody>'
    + linhas + '</tbody></table></div>';
}

function competenciasHtml(entradas, saidas) {
  const saidaPorComp = new Map((saidas.porCompetencia || []).map(function (item) {
    return [item.competencia, item];
  }));
  if (!entradas.porCompetencia || !entradas.porCompetencia.length) return '';
  const linhas = entradas.porCompetencia.map(function (entrada) {
    const saida = saidaPorComp.get(entrada.competencia);
    const completa = !entrada.semValor && saida && !saida.semValor && saida.valorCentavos > 0;
    const razao = completa
      ? Math.round((entrada.valorCentavos / saida.valorCentavos) * 100) / 100 : null;
    return '<tr><td>' + labelCompetencia(entrada.competencia)
      + '</td><td class="r">R$ ' + fBRL(entrada.valorCentavos)
      + '</td><td class="r">' + entrada.notas
      + '</td><td class="r">' + (saida ? 'R$ ' + fBRL(saida.valorCentavos) : '—')
      + '</td><td class="r">' + (razao == null ? '—' : fRazao(razao)) + '</td></tr>';
  }).join('');
  return '<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>'
    + '<th>Competência</th><th class="r">Entradas</th><th class="r">Notas</th>'
    + '<th class="r">Saídas</th><th class="r">Ent. ÷ saí.</th></tr></thead><tbody>'
    + linhas + '</tbody></table></div>';
}

function css() {
  return [
    '.bloco-C0N .sec{color:#1f2733}',
    '.bloco-C0N .txt{font-size:9px;line-height:1.45;margin:0 0 8px}',
    '.bloco-C0N .muted,.bloco-C0N .leg{color:#5a6473}',
    '.bloco-C0N .leg{margin-top:8px;font-size:7.5px;line-height:1.4}',
    '.bloco-C0N .c0n-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:10px 0}',
    '.bloco-C0N .c0n-card{padding:8px;border:1px solid #d9dee7;border-radius:7px;background:#fff}',
    '.bloco-C0N .c0n-card__k{font-size:8px;font-weight:800;color:#5a6473;text-transform:uppercase}',
    '.bloco-C0N .c0n-card__v{margin-top:4px;font-size:14px;font-weight:850;color:var(--brand,#15223f)}',
    '.bloco-C0N .c0n-card__n{margin-top:3px;font-size:7px;color:#5a6473}',
    '.bloco-C0N .c0n-flag{margin:10px 0;padding:9px 10px;border-radius:8px;font-size:8.5px;line-height:1.45}',
    '.bloco-C0N .c0n-flag--alerta{border:1.5px solid #c2410c;background:#fff7ed;color:#7c2d12}',
    '.bloco-C0N .c0n-flag--atencao{border:1px solid var(--gold,#c6a23a);background:#fffdf5;color:#1f2733}',
    '.bloco-C0N .c0n-flag--sem_base,.bloco-C0N .c0n-flag--base_incompleta{border:1px solid #d9dee7;background:#f8fafc;color:#5a6473}',
    '.bloco-C0N .c0n-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-C0N .c0n-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-C0N .c0n-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
  ].join('\n');
}

function tituloFaixa(texto) {
  return '<div class="sec-h c0n-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function corpo(entradas, saidas) {
  if (!entradas || !saidas) throw new Error('DOCUMENTO_V3_C0N_CONTEXTO_FISCAL_AUSENTE');
  if (!entradas.notas) {
    return '<p class="txt muted">Não encontramos notas tomadas (compra ou serviço tomado) na janela de 12 meses. '
      + 'Importe os documentos de compra e os serviços tomados para formar a base fiscal de entradas.</p>';
  }
  const avaliacao = avaliarRazao(entradas, saidas);
  const mensagem = avaliacao.nivel === 'ok'
    ? '<div class="leg">' + avaliacao.texto + '</div>'
    : '<div class="c0n-flag c0n-flag--' + avaliacao.nivel + '">' + avaliacao.texto + '</div>';
  return '<p class="txt">O que a empresa comprou nos mesmos 12 meses usados no faturamento.</p>'
    + cardsHtml(entradas, saidas, avaliacao) + composicaoHtml(entradas) + mensagem
    + competenciasHtml(entradas, saidas);
}

function render(ctx = {}) {
  const fiscal = ctx.fiscal;
  if (!fiscal || !fiscal.entradas || !fiscal.saidas) throw new Error('DOCUMENTO_V3_C0N_CONTEXTO_FISCAL_AUSENTE');
  const cabeca = '<div class="rt3-bloco bloco-C0N" data-bloco="C0N"><div class="sec">'
    + '<div class="rt3-cap c0n-cap">Notas de entrada</div><hr class="rt3-cap-rule c0n-cap-rule">';
  const rodape = '<div class="leg">Esta é a camada documental. A existência da entrada não confirma, '
    + 'sozinha, direito ou valor de crédito de IBS/CBS; essa classificação pertence ao motor '
    + 'tributário e às provas da operação.</div></div></div>';
  if (ctx.fiscalFilial && ctx.fiscalPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpo(fiscal.entradas, fiscal.saidas)
      + tituloFaixa('Filial') + corpo(ctx.fiscalFilial.entradas, ctx.fiscalFilial.saidas)
      + tituloFaixa('Pessoa jurídica') + corpo(
        ctx.fiscalPessoaJuridica.entradas, ctx.fiscalPessoaJuridica.saidas)
      + rodape;
  }
  return cabeca + corpo(fiscal.entradas, fiscal.saidas) + rodape;
}

module.exports = { META, render, css, avaliarRazao };
