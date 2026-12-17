/**
 * Bloco C0T — Principais clientes (tomadores).
 * Posição: entre C0D (emissão) e B0 (RBT12).
 * Top 10 por qtd de notas na janela RBT12 · Do cliente × Do ramo.
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'C0T',
  titulo: 'Principais clientes',
  descricao: 'Top 10 tomadores por qtd de notas (janela RBT12)',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function prefixoArtigoCredito(artigos) {
  const a = String(artigos || '').trim();
  if (!a) return '';
  const low = a.toLowerCase();
  if (low.startsWith('art.') || low.startsWith('arts.') || low.startsWith('art ')) return `${a} · `;
  return `art. ${a} · `;
}

function markCreditoClienteHtml(t) {
  const pref = prefixoArtigoCredito(t.artigosCredito);
  if (t.credita) {
    return `<span class="cred-ok">${pref}possível tomador</span>`;
  }
  if (t.statusCredito === 'incerto') {
    return `<span class="cred-warn">${pref || ''}incerto</span>`;
  }
  const motivo = String(t.motivoCredito || t.labelCredito || '').toLowerCase();
  if (t.docFmt === 'CPF' || /pessoa f[ií]sica|\bpf\b/.test(motivo)) {
    return `<span class="cred-no">não toma (PF)</span>`;
  }
  if (/imune|governo|p[uú]blic|munic[ií]p|estado|uni[aã]o|autarquia/.test(motivo)) {
    return `<span class="cred-no">não toma (órgão/imune)</span>`;
  }
  return `<span class="cred-no">${pref}não toma crédito</span>`;
}

function artigoRamoCreditoPref(artigosLabel) {
  const nums = String(artigosLabel || '').match(/\d+/g);
  if (!nums?.length) return '';
  return `art. ${nums[nums.length - 1]} · `;
}

function markCreditoRamoHtml(setorialSemCredito, artigosLabel) {
  if (setorialSemCredito) {
    return `<span class="cred-no">${artigoRamoCreditoPref(artigosLabel)}vedado</span>`;
  }
  return `<span class="cred-ok">libera</span>`;
}

function tabelaTomadoresHtml(list, setorialSemCredito, artigosLabel) {
  if (!list?.length) return '';
  const rows = list.map((t, i) => `<tr>
    <td class="n">${i + 1}</td>
    <td class="nome">${esc(t.nome)}</td>
    <td>${esc(t.docFmt)}</td>
    <td class="r">${fBRL2(t.valor)}</td>
    <td class="r">${t.notas}</td>
    <td>${markCreditoClienteHtml(t)}</td>
    <td>${markCreditoRamoHtml(setorialSemCredito, artigosLabel)}</td>
  </tr>`).join('');
  return `<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>
    <th class="n">#</th><th>Cliente</th><th>Doc</th><th class="r">Valor</th><th class="r">Notas</th><th>Do cliente</th><th>Do ramo</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`;
}

function painelHtml(titulo, list, tom, setorialSemCredito, artigosLabel) {
  if (!list?.length) return '';
  return `<div class="reco-painel reco-painel--${tom}">
    <div class="reco-painel__h">${esc(titulo)}</div>
    ${tabelaTomadoresHtml(list, setorialSemCredito, artigosLabel)}
  </div>`;
}

/**
 * @param {{ topTomadores?: object, enquadramentoLeve?: object }} ctx
 */
function render(ctx = {}) {
  const top = ctx.topTomadores;
  const enq = ctx.enquadramentoLeve?.enquadramento || null;
  const setorialSemCredito = !!(enq && (enq.creditoAdquirente === false || enq.hibridoCompetitivo === false));
  const artigosLabel = enq?.artigosLabel || '';
  const leg = setorialSemCredito
    ? '<b>Do ramo = vedado</b> (art. no badge). <b>Do cliente</b> = tipo do comprador (mesmo LTDA não credita por causa do ramo).'
    : '<b>Do cliente</b> = comprador · <b>Do ramo</b> = se a atividade veda crédito ao adquirente.';

  const venda = top?.venda || [];
  const servico = top?.servico || [];
  const vazio = !venda.length && !servico.length;

  let corpo;
  if (vazio) {
    corpo = '<p class="txt muted">Não encontramos tomadores identificados nas notas (janela RBT12) para listar aqui.</p>';
  } else if (venda.length && servico.length) {
    corpo = `<div class="reco-split">
      ${painelHtml('Venda / mercadoria (NF-e) — top 10 por notas', venda, 'venda', setorialSemCredito, artigosLabel)}
      ${painelHtml('Serviço (NFS-e) — top 10 por notas', servico, 'servico', setorialSemCredito, artigosLabel)}
    </div>`;
  } else if (venda.length) {
    corpo = painelHtml('Venda / mercadoria (NF-e) — top 10 por notas', venda, 'venda', setorialSemCredito, artigosLabel);
  } else {
    corpo = painelHtml('Serviço (NFS-e) — top 10 por notas', servico, 'servico', setorialSemCredito, artigosLabel);
  }

  return `<div class="bloco bloco-C0T" data-bloco="C0T">
  <div class="sec">
    <div class="c0t-cap">Principais clientes</div>
    <hr class="c0t-cap-rule">
    <p class="txt">Top 10 por <b>quantidade de notas</b> na janela do RBT12 — quem compra de você.</p>
    <div class="reco-clientes">
      <div class="reco-clientes__t">Principais clientes — top 10 por qtd de notas (janela RBT12)</div>
      ${corpo}
      <div class="leg">${leg}</div>
    </div>
  </div>
</div>`;
}

module.exports = { META, render };
