// /**
//  * Bloco C0T — Principais clientes (tomadores).
//  * Posição: entre C0D (emissão) e B0 (RBT12).
//  * Top 10 por qtd de notas na janela RBT12 · Do cliente × Do ramo.
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'C0T',
//   titulo: 'Principais clientes',
//   descricao: 'Top 10 tomadores por qtd de notas (janela RBT12)',
// };
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function prefixoArtigoCredito(artigos) {
//   const a = String(artigos || '').trim();
//   if (!a) return '';
//   const low = a.toLowerCase();
//   if (low.startsWith('art.') || low.startsWith('arts.') || low.startsWith('art ')) return `${a} · `;
//   return `art. ${a} · `;
// }
//
// function markCreditoClienteHtml(t) {
//   const pref = prefixoArtigoCredito(t.artigosCredito);
//   if (t.credita) {
//     return `<span class="cred-ok">${pref}possível tomador</span>`;
//   }
//   if (t.statusCredito === 'incerto') {
//     return `<span class="cred-warn">${pref || ''}incerto</span>`;
//   }
//   const motivo = String(t.motivoCredito || t.labelCredito || '').toLowerCase();
//   if (t.docFmt === 'CPF' || /pessoa f[ií]sica|\bpf\b/.test(motivo)) {
//     return `<span class="cred-no">não toma (PF)</span>`;
//   }
//   if (/imune|governo|p[uú]blic|munic[ií]p|estado|uni[aã]o|autarquia/.test(motivo)) {
//     return `<span class="cred-no">não toma (órgão/imune)</span>`;
//   }
//   return `<span class="cred-no">${pref}não toma crédito</span>`;
// }
//
// function artigoRamoCreditoPref(artigosLabel) {
//   const nums = String(artigosLabel || '').match(/\d+/g);
//   if (!nums?.length) return '';
//   return `art. ${nums[nums.length - 1]} · `;
// }
//
// function markCreditoRamoHtml(setorialSemCredito, artigosLabel) {
//   if (setorialSemCredito) {
//     return `<span class="cred-no">${artigoRamoCreditoPref(artigosLabel)}vedado</span>`;
//   }
//   return `<span class="cred-ok">libera</span>`;
// }
//
// function tabelaTomadoresHtml(list, setorialSemCredito, artigosLabel) {
//   if (!list?.length) return '';
//   const rows = list.map((t, i) => `<tr>
//     <td class="n">${i + 1}</td>
//     <td class="nome">${esc(t.nome)}</td>
//     <td>${esc(t.docFmt)}</td>
//     <td class="r">${fBRL2(t.valor)}</td>
//     <td class="r">${t.notas}</td>
//     <td>${markCreditoClienteHtml(t)}</td>
//     <td>${markCreditoRamoHtml(setorialSemCredito, artigosLabel)}</td>
//   </tr>`).join('');
//   return `<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>
//     <th class="n">#</th><th>Cliente</th><th>Doc</th><th class="r">Valor</th><th class="r">Notas</th><th>Do cliente</th><th>Do ramo</th>
//   </tr></thead><tbody>${rows}</tbody></table></div>`;
// }
//
// function painelHtml(titulo, list, tom, setorialSemCredito, artigosLabel) {
//   if (!list?.length) return '';
//   return `<div class="reco-painel reco-painel--${tom}">
//     <div class="reco-painel__h">${esc(titulo)}</div>
//     ${tabelaTomadoresHtml(list, setorialSemCredito, artigosLabel)}
//   </div>`;
// }
//
// /**
//  * @param {{ topTomadores?: object, enquadramentoLeve?: object }} ctx
//  */
// function render(ctx = {}) {
//   const top = ctx.topTomadores;
//   const enq = ctx.enquadramentoLeve?.enquadramento || null;
//   const setorialSemCredito = !!(enq && (enq.creditoAdquirente === false || enq.hibridoCompetitivo === false));
//   const artigosLabel = enq?.artigosLabel || '';
//   const leg = setorialSemCredito
//     ? '<b>Do ramo = vedado</b> (art. no badge). <b>Do cliente</b> = tipo do comprador (mesmo LTDA não credita por causa do ramo).'
//     : '<b>Do cliente</b> = comprador · <b>Do ramo</b> = se a atividade veda crédito ao adquirente.';
//
//   const venda = top?.venda || [];
//   const servico = top?.servico || [];
//   const vazio = !venda.length && !servico.length;
//
//   let corpo;
//   if (vazio) {
//     corpo = '<p class="txt muted">Não encontramos tomadores identificados nas notas (janela RBT12) para listar aqui.</p>';
//   } else if (venda.length && servico.length) {
//     corpo = `<div class="reco-split">
//       ${painelHtml('Venda / mercadoria (NF-e) — top 10 por notas', venda, 'venda', setorialSemCredito, artigosLabel)}
//       ${painelHtml('Serviço (NFS-e) — top 10 por notas', servico, 'servico', setorialSemCredito, artigosLabel)}
//     </div>`;
//   } else if (venda.length) {
//     corpo = painelHtml('Venda / mercadoria (NF-e) — top 10 por notas', venda, 'venda', setorialSemCredito, artigosLabel);
//   } else {
//     corpo = painelHtml('Serviço (NFS-e) — top 10 por notas', servico, 'servico', setorialSemCredito, artigosLabel);
//   }
//
//   return `<div class="bloco bloco-C0T" data-bloco="C0T">
//   <div class="sec">
//     <div class="c0t-cap">Principais clientes</div>
//     <hr class="c0t-cap-rule">
//     <p class="txt">Top 10 por <b>quantidade de notas</b> na janela do RBT12 — quem compra de você.</p>
//     <div class="reco-clientes">
//       <div class="reco-clientes__t">Principais clientes — top 10 por qtd de notas (janela RBT12)</div>
//       ${corpo}
//       <div class="leg">${leg}</div>
//     </div>
//   </div>
// </div>`;
// }
//
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — principais compradores da camada fiscal canônica
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'C0T',
  titulo: 'Principais clientes',
  descricao: 'Top 10 tomadores por quantidade de notas na janela fiscal',
};

function fBRL(centavos) {
  return (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function creditoClienteHtml(item) {
  const perfil = item.perfilCliente;
  if (perfil?.estado === 'potencial') return '<span class="cred-ok">' + esc(perfil.rotulo) + '</span>';
  if (perfil?.estado === 'nao_elegivel') return '<span class="cred-no">' + esc(perfil.rotulo) + '</span>';
  if (perfil?.rotulo) return '<span class="cred-warn">' + esc(perfil.rotulo) + '</span>';
  if (item.docTipo === 'cpf') return '<span class="cred-no">não toma (PF)</span>';
  if (item.docTipo === 'ausente') return '<span class="cred-warn">não identificado</span>';
  return '<span class="cred-warn">a confirmar</span>';
}

function creditoRamoHtml(item) {
  if (item.creditoRamo === true) return '<span class="cred-ok">libera</span>';
  if (item.creditoRamo === false) return '<span class="cred-no">vedado</span>';
  return '<span class="cred-warn">a confirmar</span>';
}

function tabelaHtml(lista) {
  if (!lista?.length) return '';
  const linhas = lista.map(function (item, indice) {
    return '<tr><td class="n">' + (indice + 1)
      + '</td><td class="nome">' + esc(item.nome)
      + '</td><td>' + esc(item.docFmt)
      + '</td><td class="r">' + fBRL(item.valorCentavos)
      + '</td><td class="r">' + item.notas
      + '</td><td>' + creditoClienteHtml(item)
      + '</td><td>' + creditoRamoHtml(item) + '</td></tr>';
  }).join('');
  return '<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>'
    + '<th class="n">#</th><th>Cliente</th><th>Doc</th><th class="r">Valor</th>'
    + '<th class="r">Notas</th><th>Do cliente</th><th>Do ramo</th>'
    + '</tr></thead><tbody>' + linhas + '</tbody></table></div>';
}

function painelHtml(titulo, lista, tom) {
  if (!lista?.length) return '';
  return '<div class="reco-painel reco-painel--' + tom + '">'
    + '<div class="reco-painel__h">' + esc(titulo) + '</div>'
    + tabelaHtml(lista) + '</div>';
}

function tituloFaixa(texto) {
  return '<div class="sec-h c0t-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function corpo(top) {
  if (!top) throw new Error('DOCUMENTO_V3_C0T_CONTEXTO_AUSENTE');
  const venda = top.venda || [];
  const servico = top.servico || [];
  let corpoHtml = '';
  if (!venda.length && !servico.length) {
    corpoHtml = '<p class="txt muted">Não encontramos tomadores nas notas da janela fiscal para listar aqui.</p>';
  } else if (venda.length && servico.length) {
    corpoHtml = '<div class="reco-split">'
      + painelHtml('Venda / mercadoria (NF-e) - top 10 por notas', venda, 'venda')
      + painelHtml('Serviço (NFS-e) - top 10 por notas', servico, 'servico') + '</div>';
  } else if (venda.length) {
    corpoHtml = painelHtml('Venda / mercadoria (NF-e) - top 10 por notas', venda, 'venda');
  } else {
    corpoHtml = painelHtml('Serviço (NFS-e) - top 10 por notas', servico, 'servico');
  }
  const alerta = top.documentosSemValor
    ? '<div class="c0t-alerta">Há ' + top.documentosSemValor
      + ' nota(s) sem valor conhecido; elas não entraram no ranking.</div>' : '';
  return corpoHtml + alerta;
}

function render(ctx = {}) {
  const top = ctx.topTomadores;
  if (!top) throw new Error('DOCUMENTO_V3_C0T_CONTEXTO_AUSENTE');
  const cabeca = '<div class="rt3-bloco bloco-C0T" data-bloco="C0T"><div class="sec">'
    + '<div class="rt3-cap c0t-cap">Principais clientes</div><hr class="rt3-cap-rule c0t-cap-rule">'
    + '<p class="txt">Top 10 por <b>quantidade de notas</b> na janela do RBT12 - quem compra de você.</p>'
    + '<div class="reco-clientes"><div class="reco-clientes__t">'
    + 'Principais clientes - top 10 por qtd de notas (janela RBT12)</div>';
  const rodape = '<div class="leg"><b>Do cliente</b> = perfil cadastral do comprador (CNPJ/cache/consulta), não prova do crédito. '
    + '<b>Do ramo</b> = conclusão da operação pelo Motor V3. O crédito só é potencial quando os dois eixos permitem; uso, destaque e extinção ainda precisam ser comprovados.</div></div>'
    + '</div></div>';
  if (ctx.topTomadoresFilial && ctx.topTomadoresPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpo(top)
      + tituloFaixa('Filial') + corpo(ctx.topTomadoresFilial)
      + tituloFaixa('Pessoa jurídica') + corpo(ctx.topTomadoresPessoaJuridica)
      + rodape;
  }
  return cabeca + corpo(top) + rodape;
}

function css() {
  return [
    '.bloco-C0T .reco-clientes{margin-top:8px}',
    '.bloco-C0T .reco-painel:first-child{border-top:0}',
    '.bloco-C0T .satable-wrap{margin:0;border:0;border-radius:0}',
    '.bloco-C0T .satable .n{width:26px;text-align:center}',
    '.bloco-C0T .satable .nome{font-weight:700}',
    '.bloco-C0T .c0t-alerta{margin-top:7px;padding:6px 8px;border:1px solid #d9dee7;border-radius:6px;background:#f8fafc;color:#5a6473;font-size:7.5px}',
    '.bloco-C0T .c0t-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-C0T .c0t-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-C0T .c0t-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
  ].join('\n');
}

module.exports = { META, render, css, tabelaHtml, creditoClienteHtml, creditoRamoHtml };
