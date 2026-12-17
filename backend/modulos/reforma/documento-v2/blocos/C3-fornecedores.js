/**
 * Bloco C3 — Principais fornecedores (final do PDF, após C2).
 * Top 10 por qtd de notas tomadas na janela RBT12 · coluna Regime.
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'C3',
  titulo: 'Principais fornecedores',
  descricao: 'Top 10 fornecedores por qtd de notas tomadas (janela RBT12)',
};

const LEG = 'Notas <b>tomadas</b> (empresa = destinatário). Nome/valor/notas sempre listados. <b>Regime</b> = consulta CNPJ (cache). Simples/MEI/LP/LR quando a API informar; senão <b>não conseguido consultar</b>.';

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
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
    <td class="r">${fBRL2(t.valor)}</td>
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
 * @param {{ topFornecedores?: object }} ctx
 */
function render(ctx = {}) {
  const top = ctx.topFornecedores;
  const compra = top?.compra || [];
  const servico = top?.servico || [];
  const vazio = !compra.length && !servico.length;

  let corpo;
  if (vazio) {
    corpo = '<p class="txt muted">Não encontramos notas tomadas (entrada/serviço tomado) na janela RBT12. Importe os XMLs no Faturamento para listar fornecedores.</p>';
  } else if (compra.length && servico.length) {
    corpo = `<div class="reco-split">
      ${painelHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra')}
      ${painelHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico')}
    </div>`;
  } else if (compra.length) {
    corpo = painelHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra');
  } else {
    corpo = painelHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico');
  }

  return `<div class="bloco bloco-C3" data-bloco="C3">
  <div class="sec">
    <div class="c3-cap">Principais fornecedores</div>
    <hr class="c3-cap-rule">
    <p class="txt">Top 10 por <b>quantidade de notas tomadas</b> na janela do RBT12 — de quem você compra.</p>
    <div class="reco-clientes reco-fornecedores">
      <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
      ${corpo}
      <div class="leg">${LEG}</div>
    </div>
  </div>
</div>`;
}

module.exports = { META, render };
