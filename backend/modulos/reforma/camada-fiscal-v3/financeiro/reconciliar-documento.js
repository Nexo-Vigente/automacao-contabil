'use strict';

const { ratearCentavos } = require('./ratear-centavos');
const { classificarNaturezaOperacao } = require('../natureza-operacao');

function inteiro(valor) {
  const n = Number(valor);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Concilia o total canônico do documento com seus itens.
 *
 * O valor original permanece em `valorOriginalCentavos`; `valorCentavos` passa a
 * ser a base fiscal líquida que cruza a ponte do Motor V3. Itens neutros não
 * recebem parcela de receita ou crédito por simples rateio documental.
 */
function reconciliarDocumento({ itens = [], valorTotalCentavos, sentido, tipo } = {}) {
  const total = inteiro(valorTotalCentavos);
  const classificados = (itens || []).map((item) => ({
    item,
    original: inteiro(item?.valorCentavos),
    documental: inteiro(item?.valorDocumentalCalculadoCentavos),
    natureza: classificarNaturezaOperacao({
      sentido, tipo, cfop: item?.cfop, totalDocumentoCentavos: total,
    }),
  }));

  if (total == null || !classificados.length) {
    return Object.freeze({
      itens: Object.freeze(classificados.map(({ item, original, natureza }) => Object.freeze({
        ...item, valorOriginalCentavos: original, naturezaOperacao: natureza,
      }))),
      conciliacao: Object.freeze({
        estado: total == null ? 'total_ausente' : 'itens_ausentes',
        totalDocumentoCentavos: total, totalOriginalItensCentavos: null,
        totalReconciliadoCentavos: null, ajusteCentavos: null,
      }),
    });
  }

  const totalOriginal = classificados.reduce((soma, x) => soma + Math.max(0, x.original || 0), 0);
  const totalDocumentalCalculado = classificados.reduce(
    (soma, x) => soma + Math.max(0, x.documental ?? x.original ?? 0), 0
  );
  const elegivelReceita = classificados.map((x, indice) => {
    if (total < 0) return indice;
    if (sentido === 'saida') return x.natureza.efeitoReceita === 'soma' ? indice : null;
    return indice;
  }).filter((indice) => indice != null);
  const pesoDo = (indice) => Math.max(
    0, classificados[indice].documental ?? classificados[indice].original ?? 0
  );
  const porIndice = new Map();
  let alvos;
  let quantidadeElegiveis = 0;
  let quantidadeNeutros = 0;

  if (sentido === 'entrada' && total >= 0) {
    /*
     * A NF-e pode trazer bonificação/remessa fora do vNF. Portanto, o total não
     * pode ser redistribuído cegamente entre todos os itens: preservamos primeiro
     * a parcela documental elegível e só destinamos o saldo real aos neutros.
     */
    const elegiveis = classificados.map((x, indice) => (
      x.natureza.efeitoCredito !== 'inelegivel' ? indice : null
    )).filter((indice) => indice != null);
    const neutros = classificados.map((x, indice) => (
      x.natureza.efeitoCredito === 'inelegivel' ? indice : null
    )).filter((indice) => indice != null);
    quantidadeElegiveis = elegiveis.length;
    quantidadeNeutros = neutros.length;
    const somaElegivel = elegiveis.reduce((soma, indice) => soma + pesoDo(indice), 0);
    const somaNeutra = neutros.reduce((soma, indice) => soma + pesoDo(indice), 0);
    let alvoElegivel = Math.min(total, somaElegivel);
    const restante = total - alvoElegivel;
    const alvoNeutro = Math.min(restante, somaNeutra);
    const excedente = restante - alvoNeutro;
    if (elegiveis.length) alvoElegivel += excedente;

    const distribuir = (indicesAlvo, alvo) => {
      if (!indicesAlvo.length) return;
      const partes = ratearCentavos(alvo, indicesAlvo.map(pesoDo));
      indicesAlvo.forEach((indice, posicao) => porIndice.set(indice, partes[posicao]));
    };
    distribuir(elegiveis, alvoElegivel);
    distribuir(neutros, elegiveis.length ? alvoNeutro : total);
    alvos = [...elegiveis, ...neutros];
  } else {
    alvos = elegivelReceita.length
      ? elegivelReceita : classificados.map((_, indice) => indice);
    quantidadeElegiveis = elegivelReceita.length;
    quantidadeNeutros = classificados.length - quantidadeElegiveis;
    const partes = ratearCentavos(total, alvos.map(pesoDo));
    alvos.forEach((indice, posicao) => porIndice.set(indice, partes[posicao]));
  }

  const reconciliados = classificados.map(({ item, original, natureza }, indice) => {
    const fiscal = porIndice.get(indice) || 0;
    return Object.freeze({
      ...item,
      valorOriginalCentavos: original,
      valorCentavos: fiscal,
      ajusteDocumentoCentavos: original == null ? null : fiscal - original,
      naturezaOperacao: natureza,
    });
  });
  const soma = reconciliados.reduce((totalItens, item) => totalItens + (item.valorCentavos || 0), 0);
  if (soma !== total) {
    throw new Error(`CAMADA_FISCAL_V3_CONCILIACAO: ${soma} != ${total}`);
  }

  return Object.freeze({
    itens: Object.freeze(reconciliados),
    conciliacao: Object.freeze({
      estado: sentido === 'entrada' || elegivelReceita.length
        ? 'conciliado' : 'conciliado_sem_natureza_elegivel',
      totalDocumentoCentavos: total,
      totalOriginalItensCentavos: totalOriginal,
      totalDocumentalCalculadoCentavos: totalDocumentalCalculado,
      totalReconciliadoCentavos: soma,
      ajusteCentavos: total - totalOriginal,
      residualDocumentalCentavos: total - totalDocumentalCalculado,
      itens: reconciliados.length,
      itensElegiveis: quantidadeElegiveis,
      itensNeutros: quantidadeNeutros,
      metodo: 'maior_resto_sobre_itens_elegiveis',
    }),
  });
}

module.exports = { reconciliarDocumento };
