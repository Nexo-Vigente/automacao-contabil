'use strict';

function dataUtc(texto) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(texto || ''))) return null;
  const data = new Date(`${texto}T00:00:00.000Z`);
  return Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== texto ? null : data;
}

function fatiarJanelas(inicio, fim, meses = 2) {
  const inicial = dataUtc(inicio);
  const final = dataUtc(fim);
  if (!inicial || !final || inicial > final) throw new Error('IMPORTADOR_V2_SIEG_PERIODO_INVALIDO');
  const janelas = [];
  let cursor = inicial;
  while (cursor <= final) {
    const proximo = new Date(cursor);
    const dia = proximo.getUTCDate();
    proximo.setUTCMonth(proximo.getUTCMonth() + meses);
    if (proximo.getUTCDate() !== dia) proximo.setUTCDate(0);
    proximo.setUTCDate(proximo.getUTCDate() - 1);
    const finalJanela = proximo > final ? final : proximo;
    janelas.push({ inicio: cursor.toISOString().slice(0, 10), fim: finalJanela.toISOString().slice(0, 10) });
    cursor = new Date(finalJanela);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return janelas;
}

module.exports = { fatiarJanelas };
