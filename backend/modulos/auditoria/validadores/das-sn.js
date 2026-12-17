/**
 * Validador — guia DAS do Simples Nacional (PGDAS-D). Upload manual na Auditoria.
 * Delega ao núcleo compartilhado (_guia-das) com regime 'sn'.
 */
const core = require('./_guia-das');
const { pareceGuiaDasSn } = require('../lib/marcadores');

module.exports = {
  tipo: 'das_sn',
  label: 'guia DAS do Simples Nacional (PGDAS)',
  reconhece(texto, filename) {
    return pareceGuiaDasSn(texto, filename);
  },
  validar(ctx) {
    return core.validar('sn', ctx);
  },
};
