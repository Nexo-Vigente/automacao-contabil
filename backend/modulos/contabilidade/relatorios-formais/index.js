const livroDiario = require('./livro-diario');
const dfcIndireta = require('./dfc-indireta');
const dmplDlpa = require('./dmpl-dlpa');

module.exports = {
  ...livroDiario,
  ...dfcIndireta,
  ...dmplDlpa,
};
