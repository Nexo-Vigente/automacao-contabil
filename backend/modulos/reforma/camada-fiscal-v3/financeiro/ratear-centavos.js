'use strict';

/**
 * Rateio determinístico pelo maior resto.
 *
 * Aceita total assinado, trabalha exclusivamente em centavos inteiros e garante
 * que a soma das parcelas seja exatamente o total. Pesos negativos são ignorados.
 */
function ratearCentavos(totalCentavos, pesos = []) {
  const total = Number(totalCentavos);
  if (!Number.isSafeInteger(total)) throw new Error('CAMADA_FISCAL_V3_RATEIO_TOTAL_INVALIDO');
  if (!Array.isArray(pesos) || !pesos.length) return [];

  const sinal = total < 0 ? -1 : 1;
  const alvo = Math.abs(total);
  const normalizados = pesos.map((peso, indice) => ({
    indice,
    peso: Math.max(0, Number(peso) || 0),
  }));
  const somaPesos = normalizados.reduce((soma, item) => soma + item.peso, 0);
  const efetivos = somaPesos > 0
    ? normalizados
    : normalizados.map((item) => ({ ...item, peso: 1 }));
  const denominador = efetivos.reduce((soma, item) => soma + item.peso, 0);
  const partes = efetivos.map((item) => {
    const exato = denominador > 0 ? (alvo * item.peso) / denominador : 0;
    const base = Math.floor(exato);
    return { ...item, base, resto: exato - base };
  });
  let falta = alvo - partes.reduce((soma, item) => soma + item.base, 0);
  partes.sort((a, b) => b.resto - a.resto || a.indice - b.indice);
  for (let i = 0; i < falta; i += 1) partes[i].base += 1;
  return partes
    .sort((a, b) => a.indice - b.indice)
    .map((item) => item.base * sinal);
}

module.exports = { ratearCentavos };
