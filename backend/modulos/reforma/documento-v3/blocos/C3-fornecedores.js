// ═══════════════════════════════════════════════════════════════════════════
// LEGADO V2 — CÓPIA INTEGRAL IMUTÁVEL
//
// Fonte: backend/modulos/reforma/documento-v2/blocos/C3-fornecedores.js
// Remover apenas o prefixo "// " reconstitui o arquivo byte a byte.
// Não é importado, não é executado: existe para auditar a conversão.
// ═══════════════════════════════════════════════════════════════════════════
// /**
//  * Bloco C3 — Principais fornecedores (final do PDF, após C2).
//  * Top 10 por qtd de notas tomadas na janela RBT12 · coluna Regime.
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'C3',
//   titulo: 'Principais fornecedores',
//   descricao: 'Top 10 fornecedores por qtd de notas tomadas (janela RBT12)',
// };
//
// const LEG = 'Notas <b>tomadas</b> (empresa = destinatário). Nome/valor/notas sempre listados. <b>Regime</b> = consulta CNPJ (cache). Simples/MEI/LP/LR quando a API informar; senão <b>não conseguido consultar</b>.';
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function markRegimeHtml(t) {
//   const tom = t.regimeTom || 'incerto';
//   const label = esc(t.regimeLabel || '—');
//   if (tom === 'simples' || tom === 'mei') {
//     return `<span class="cred-ok">${label}</span>`;
//   }
//   if (tom === 'fora') {
//     return `<span class="cred-warn">${label}</span>`;
//   }
//   if (tom === 'pf') {
//     return `<span class="cred-no">${label}</span>`;
//   }
//   return `<span class="cred-warn">${label}</span>`;
// }
//
// function tabelaHtml(list) {
//   if (!list?.length) return '';
//   const rows = list.map((t, i) => `<tr>
//     <td class="n">${i + 1}</td>
//     <td class="nome">${esc(t.nome)}</td>
//     <td>${esc(t.docFmt)}</td>
//     <td class="r">${fBRL2(t.valor)}</td>
//     <td class="r">${t.notas}</td>
//     <td>${markRegimeHtml(t)}</td>
//   </tr>`).join('');
//   return `<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>
//     <th class="n">#</th><th>Fornecedor</th><th>Doc</th><th class="r">Valor</th><th class="r">Notas</th><th>Regime</th>
//   </tr></thead><tbody>${rows}</tbody></table></div>`;
// }
//
// function painelHtml(titulo, list, fam) {
//   if (!list?.length) return '';
//   return `<div class="reco-painel reco-painel--${fam}">
//     <div class="reco-painel__h">${esc(titulo)}</div>
//     ${tabelaHtml(list)}
//   </div>`;
// }
//
// /**
//  * @param {{ topFornecedores?: object }} ctx
//  */
// function render(ctx = {}) {
//   const top = ctx.topFornecedores;
//   const compra = top?.compra || [];
//   const servico = top?.servico || [];
//   const vazio = !compra.length && !servico.length;
//
//   let corpo;
//   if (vazio) {
//     corpo = '<p class="txt muted">Não encontramos notas tomadas (entrada/serviço tomado) na janela RBT12. Importe os XMLs no Faturamento para listar fornecedores.</p>';
//   } else if (compra.length && servico.length) {
//     corpo = `<div class="reco-split">
//       ${painelHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra')}
//       ${painelHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico')}
//     </div>`;
//   } else if (compra.length) {
//     corpo = painelHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra');
//   } else {
//     corpo = painelHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico');
//   }
//
//   return `<div class="bloco bloco-C3" data-bloco="C3">
//   <div class="sec">
//     <div class="c3-cap">Principais fornecedores</div>
//     <hr class="c3-cap-rule">
//     <p class="txt">Top 10 por <b>quantidade de notas tomadas</b> na janela do RBT12 — de quem você compra.</p>
//     <div class="reco-clientes reco-fornecedores">
//       <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
//       ${corpo}
//       <div class="leg">${LEG}</div>
//     </div>
//   </div>
// </div>`;
// }
//
// module.exports = { META, render };
/* ═══════════════════════════════════════════════════════════════════════════
   V3 ATIVA — única região executada.

   Bloco C3 — Principais fornecedores. Top 10 por quantidade de notas tomadas
   na janela do RBT12.

   O QUE MUDOU EM RELAÇÃO À 2.001

   Fonte. A 2.001 chamava `fornecedores-leve-v2` → `reforma-perfil.service`, que
   ia ao banco por conta própria. Aqui o dado chega pronto no contexto: a
   `camada-fiscal-v3` agrega as entradas por emitente (`agregar-fornecedores`) e
   o perfil cadastral vem do mesmo cache de CNPJ que o C0T já aqueceu.

   Fronteira que a V3 mantém explícita. O perfil cadastral responde "este
   parceiro TOMA crédito?" — pergunta do adquirente. Do fornecedor a pergunta é
   outra: "comprar dele GERA crédito?", e ela depende do tratamento da operação,
   não do cadastro dele. Este bloco lista o REGIME, que é fato cadastral, e não
   afirma crédito. Quem responde crédito é o C4, com o Motor V3.

   Apresentação. HTML e classes preservados da 2.001; só a raiz troca `bloco`
   por `rt3-bloco`, como nos demais blocos da V3.
   ═══════════════════════════════════════════════════════════════════════════ */

const { esc } = require('../tema-v3');

const META = {
  id: 'C3',
  titulo: 'Principais fornecedores',
  descricao: 'Top 10 fornecedores por qtd de notas tomadas (janela RBT12)',
};

const LEG = 'Notas <b>tomadas</b> (empresa = destinatário). Nome/valor/notas sempre listados. <b>Regime</b> = consulta CNPJ (cache). Simples/MEI/LP/LR quando a API informar; senão <b>não conseguido consultar</b>.';

/** Centavos inteiros → reais formatados. A camada fiscal soma em centavos. */
function fBRL2Centavos(centavos) {
  return (Number(centavos || 0) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function markRegimeHtml(t) {
  const tom = t.regimeTom || 'incerto';
  const label = esc(t.regimeLabel || '—');
  if (tom === 'simples' || tom === 'mei') {
    return `<span class="cred-ok">${label}</span>`;
  }
  if (tom === 'fora') {
    return `<span class="cred-warn">${label}</span>`;
  }
  if (tom === 'pf') {
    return `<span class="cred-no">${label}</span>`;
  }
  return `<span class="cred-warn">${label}</span>`;
}

function tabelaHtml(list) {
  if (!list?.length) return '';
  const rows = list.map((t, i) => `<tr>
    <td class="n">${i + 1}</td>
    <td class="nome">${esc(t.nome)}</td>
    <td>${esc(t.docFmt)}</td>
    <td class="r">${fBRL2Centavos(t.valorCentavos)}</td>
    <td class="r">${t.notas}</td>
    <td>${markRegimeHtml(t)}</td>
  </tr>`).join('');
  return `<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>
    <th class="n">#</th><th>Fornecedor</th><th>Doc</th><th class="r">Valor</th><th class="r">Notas</th><th>Regime</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`;
}

function painelHtml(titulo, list, fam) {
  if (!list?.length) return '';
  return `<div class="reco-painel reco-painel--${fam}">
    <div class="reco-painel__h">${esc(titulo)}</div>
    ${tabelaHtml(list)}
  </div>`;
}

/**
 * Nota tomada sem valor não vira zero: some da lista e é dita no rodapé. Se ninguém
 * ficou de fora, a frase não aparece.
 */
function pendenciaHtml(top) {
  const semValor = Number(top?.documentosSemValor || 0);
  if (!semValor) return '';
  const plural = semValor > 1;
  /* "valor informado" fica no singular: quem pluraliza é a nota, não o valor. */
  return `<p class="txt muted">${semValor} nota${plural ? 's' : ''} tomada${plural ? 's' : ''} sem valor
    informado no documento — ${plural ? 'ficam' : 'fica'} fora do ranking e não ${plural ? 'entram' : 'entra'} como zero.</p>`;
}

function tituloFaixa(texto) {
  return `<div class="sec-h c3-faixa-h"><div class="bar"></div><h2>${esc(texto)}</h2></div>`;
}

function corpo(top) {
  const compra = top?.compra || [];
  const servico = top?.servico || [];
  const vazio = !compra.length && !servico.length;
  let miolo;
  if (vazio) {
    miolo = '<p class="txt muted">Não encontramos notas tomadas (entrada/serviço tomado) na janela RBT12. Importe os XMLs no Faturamento para listar fornecedores.</p>';
  } else if (compra.length && servico.length) {
    miolo = `<div class="reco-split">
      ${painelHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra')}
      ${painelHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico')}
    </div>`;
  } else if (compra.length) {
    miolo = painelHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra');
  } else {
    miolo = painelHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico');
  }
  return `${miolo}
      ${pendenciaHtml(top)}`;
}

/**
 * @param {{ topFornecedores?: object }} ctx
 */
function render(ctx = {}) {
  const top = ctx.topFornecedores;
  const cabeca = `<div class="rt3-bloco bloco-C3" data-bloco="C3">
  <div class="sec">
    <div class="c3-cap">Principais fornecedores</div>
    <hr class="c3-cap-rule">
    <p class="txt">Top 10 por <b>quantidade de notas tomadas</b> na janela do RBT12 — de quem você compra.</p>
    <div class="reco-clientes reco-fornecedores">
      <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
`;
  const rodape = `
      <div class="leg">${LEG}</div>
    </div>
  </div>
</div>`;
  if (ctx.topFornecedoresFilial && ctx.topFornecedoresPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpo(top)
      + tituloFaixa('Filial') + corpo(ctx.topFornecedoresFilial)
      + tituloFaixa('Pessoa jurídica') + corpo(ctx.topFornecedoresPessoaJuridica)
      + rodape;
  }
  return cabeca + corpo(top) + rodape;
}



/**
 * CSS do bloco, no próprio bloco.
 *
 * O título e a régua do capítulo vinham do montador da 2.001. As classes de painel
 * (`reco-*`, `satable--tom`, `cred-*`) já estão em `estilos-compartilhados-v3` e não
 * se repetem aqui.
 *
 * Regras trazidas da 2.001 com o seletor recortado para este bloco: lá uma regra só
 * atendia vários blocos, e copiar o seletor inteiro traria estilo que não é deste.
 *
 * As duas últimas vinham do `documento.css` sem escopo de bloco; aqui entram escopadas,
 * como o C0T já fez com a dele.
 */
function css() {
  return `.bloco-C3 .c3-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C3 .c3-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-C3 .reco-clientes{margin-top:8px}
.bloco-C3 p.txt.muted{color:var(--muted,#5a6473)}
.bloco-C3 .reco-fornecedores{margin-top:10px}
.bloco-C3 .satable--tom .nome{font-weight:700;max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bloco-C3 .c3-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}
.bloco-C3 .c3-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}
.bloco-C3 .c3-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}`;
}

module.exports = { META, css, render };
