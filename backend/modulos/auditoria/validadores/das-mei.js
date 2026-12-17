/**
 * Validador — guia DAS do MEI (PGMEI). Upload manual na Auditoria.
 * Delega ao núcleo compartilhado (_guia-das) com regime 'mei'.
 */
const core = require('./_guia-das');
const { pareceGuiaDasMei } = require('../lib/marcadores');

module.exports = {
  tipo: 'das_mei',
  label: 'guia DAS do MEI (PGMEI)',
  reconhece(texto, filename) {
    return pareceGuiaDasMei(texto, filename);
  },
  validar(ctx) {
    return core.validar('mei', ctx);
  },
};
