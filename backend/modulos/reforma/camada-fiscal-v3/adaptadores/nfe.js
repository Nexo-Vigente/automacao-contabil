'use strict';

const { itensBrutos, adaptarItem } = require('./comum');

function adaptar(row) {
  return itensBrutos(row).map((item, indice) => adaptarItem(row, item, indice));
}

module.exports = { adaptar };
