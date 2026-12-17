'use strict';

function alocarCentavos(total, itens) {
  if (!Number.isInteger(total) || total < 0) throw new Error('IMPORTADOR_V2_ALOCACAO_TOTAL_INVALIDO');
  if (!Array.isArray(itens) || !itens.length) throw new Error('IMPORTADOR_V2_ALOCACAO_ITENS_AUSENTES');
  if (itens.some((item) => !Number.isInteger(item.peso) || item.peso < 0)) throw new Error('IMPORTADOR_V2_ALOCACAO_PESO_INVALIDO');
  const somaPesos = itens.reduce((soma, item) => soma + item.peso, 0);
  if (somaPesos <= 0) throw new Error('IMPORTADOR_V2_ALOCACAO_PESOS_ZERADOS');
  const partes = itens.map((item, indice) => {
    const produto = total * item.peso;
    return { ...item, indice, valorCentavos: Math.floor(produto / somaPesos), resto: produto % somaPesos };
  });
  let restante = total - partes.reduce((soma, item) => soma + item.valorCentavos, 0);
  const ordem = [...partes].sort((a, b) => b.resto - a.resto || a.indice - b.indice);
  for (let indice = 0; indice < restante; indice += 1) ordem[indice].valorCentavos += 1;
  return partes.map(({ resto, indice, ...item }) => item);
}

module.exports = { alocarCentavos };
