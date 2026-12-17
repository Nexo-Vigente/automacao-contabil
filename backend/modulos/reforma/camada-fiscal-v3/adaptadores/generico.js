'use strict';

const { itensBrutos, adaptarItem, itemSinteticoServico } = require('./comum');

function adaptar(row) {
  const itens = itensBrutos(row).map((item, indice) => adaptarItem(row, item, indice));
  return itens.length ? itens : itemSinteticoServico(row);
}

module.exports = { adaptar };
