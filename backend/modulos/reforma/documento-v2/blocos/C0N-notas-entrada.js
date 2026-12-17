/**
 * Bloco C0N — Notas de entrada (acima da emissão/saídas).
 * Espelha o RBT12 pelo lado das compras e mostra a razão entradas ÷ saídas.
 * Dado vem de `creditoCompras.entradas` (agregado na mesma leitura do crédito, sem query nova).
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'C0N',
  titulo: 'Notas de entrada',
  descricao: 'Compras e serviços tomados na janela RBT12 + razão entradas ÷ saídas',
};

const LEG = 'Notas <b>tomadas</b> na mesma janela de 12 meses das saídas (empresa = destinatário). '
  + 'Serve de base para a estimativa de crédito mais adiante: só fornecedores <b>fora do Simples</b> geram o crédito cheio.';

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fRazao(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function labelCompetencia(comp) {
  const s = String(comp || '').replace(/\D/g, '');
  if (s.length !== 6) return esc(String(comp || '—'));
  return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
}

/** Razão entradas ÷ saídas + veredito. Só há flag quando a razão passa de 1. */
function avaliarRazao(entradas12m, saidas12m) {
  const ent = Number(entradas12m) || 0;
  const sai = Number(saidas12m) || 0;
  if (sai <= 0) {
    return {
      razao: null,
      nivel: 'sem_base',
      texto: 'Sem faturamento registrado na janela — não é possível comparar entradas e saídas.',
    };
  }
  const razao = Math.round((ent / sai) * 100) / 100;
  if (razao > 1) {
    return {
      razao,
      nivel: 'alerta',
      texto: `As compras dos últimos 12 meses somam <b>R$ ${fBRL2(ent)}</b>, contra <b>R$ ${fBRL2(sai)}</b> `
        + `de vendas registradas — <b>${fRazao(razao)} vezes mais</b>. Enquanto essa diferença existir, a estimativa `
        + 'de crédito zera o IBS/CBS em todos os anos e a seção de crédito não é conclusiva. '
        + 'Duas explicações possíveis: vendas do período ainda não registradas no sistema, ou formação de estoque/investimento na janela. '
        + 'Confirme qual é o caso antes de usar os números de crédito.',
    };
  }
  if (razao >= 0.8) {
    return {
      razao,
      nivel: 'atencao',
      texto: `As compras equivalem a <b>${fRazao(razao)}</b> das vendas na janela. Margem apertada: `
        + 'o crédito tende a cobrir quase todo o IBS/CBS devido.',
    };
  }
  return {
    razao,
    nivel: 'ok',
    texto: `As compras equivalem a <b>${fRazao(razao)}</b> das vendas na janela.`,
  };
}

function resumoHtml(entradas, saidas12m, aval) {
  const fam = entradas.porFamilia || {};
  const reg = entradas.porRegime || {};
  const foraSimples = Number(reg.fora) || 0;
  const simplesMei = (Number(reg.simples) || 0) + (Number(reg.mei) || 0);
  const cards = [
    ['Entradas (12 meses)', `R$ ${fBRL2(entradas.total12m)}`, `${entradas.notas} notas`],
    ['Saídas (12 meses)', `R$ ${fBRL2(saidas12m)}`, 'mesma janela'],
    ['Entradas ÷ saídas', aval.razao == null ? '—' : fRazao(aval.razao), aval.nivel === 'alerta' ? 'acima de 1,00' : 'proporção da janela'],
  ].map(([k, v, n]) => `<div class="c0n-card">
      <div class="c0n-card__k">${k}</div>
      <div class="c0n-card__v">${v}</div>
      <div class="c0n-card__n">${n}</div>
    </div>`).join('');

  const quebras = [
    ['Compra / mercadoria', fam.compra?.valor, fam.compra?.notas],
    ['Serviço tomado', fam.servico?.valor, fam.servico?.notas],
    ['Fornecedor fora do Simples', foraSimples, null],
    ['Fornecedor Simples / MEI', simplesMei, null],
  ].filter(([, v]) => Number(v) > 0.005)
    .map(([k, v, n]) => `<tr><td>${k}</td><td class="r">R$ ${fBRL2(v)}</td><td class="r">${n != null ? `${n} notas` : '—'}</td></tr>`)
    .join('');

  return `<div class="c0n-cards">${cards}</div>
    ${quebras ? `<div class="satable-wrap"><table class="satable satable--tom">
      <thead><tr><th>Composição das entradas</th><th class="r">Valor 12m</th><th class="r">Notas</th></tr></thead>
      <tbody>${quebras}</tbody>
    </table></div>` : ''}`;
}

function tabelaCompetenciasHtml(porCompetencia, mesesSaida) {
  if (!porCompetencia?.length) return '';
  const saidaPorComp = new Map(
    (mesesSaida || []).map((m) => [String(m.competencia || '').replace(/\D/g, ''), Number(m.valor) || 0])
  );
  const rows = porCompetencia.map((c) => {
    const sai = saidaPorComp.get(c.competencia);
    const razao = sai > 0 ? Math.round((c.valor / sai) * 100) / 100 : null;
    return `<tr>
      <td>${labelCompetencia(c.competencia)}</td>
      <td class="r">R$ ${fBRL2(c.valor)}</td>
      <td class="r">${c.notas}</td>
      <td class="r">${sai != null ? `R$ ${fBRL2(sai)}` : '—'}</td>
      <td class="r">${razao == null ? '—' : fRazao(razao)}</td>
    </tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--tom">
    <thead><tr>
      <th>Competência</th><th class="r">Entradas</th><th class="r">Notas</th><th class="r">Saídas</th><th class="r">Ent. ÷ saí.</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/**
 * @param {{ creditoCompras?: object, faturamento?: object }} ctx
 */
function render(ctx = {}) {
  const entradas = ctx.creditoCompras?.entradas;
  const saidas12m = Number(ctx.faturamento?.faturamento12m) || 0;

  if (!entradas || !entradas.notas) {
    return `<div class="bloco bloco-C0N" data-bloco="C0N">
  <div class="sec">
    <div class="c0n-cap">Notas de entrada</div>
    <hr class="c0n-cap-rule">
    <p class="txt muted">Não encontramos notas tomadas (compra ou serviço tomado) na janela de 12 meses. Importe os XMLs no Faturamento para que a estimativa de crédito tenha base.</p>
  </div>
</div>`;
  }

  const aval = avaliarRazao(entradas.total12m, saidas12m);
  const flag = aval.nivel === 'ok'
    ? `<div class="leg">${aval.texto}</div>`
    : `<div class="c0n-flag c0n-flag--${aval.nivel}">${aval.texto}</div>`;

  return `<div class="bloco bloco-C0N" data-bloco="C0N">
  <div class="sec">
    <div class="c0n-cap">Notas de entrada</div>
    <hr class="c0n-cap-rule">
    <p class="txt">O que a empresa comprou nos mesmos 12 meses usados no faturamento.</p>
    ${resumoHtml(entradas, saidas12m, aval)}
    ${flag}
    ${tabelaCompetenciasHtml(entradas.porCompetencia, ctx.faturamento?.meses)}
    <div class="leg">${LEG}</div>
  </div>
</div>`;
}

module.exports = { META, render, avaliarRazao };
