/**
 * API pública do módulo de Auditoria.
 *
 *   const auditoria = require('../auditoria');
 *   const resultado = await auditoria.validar({ buf, filename, tipoEsperado, empresa, competencia });
 *   const feito = auditoria.entregaValidada(arquivos); // veredito de status por tipo
 *
 * validar → { valido, erros:[], avisos:[], extraido:{ cnpj, competencia, ... }, metodo, validadoEm }
 * entregaValidada → boolean "feito" a partir do `validacao` já salvo (decisão do validador do tipo).
 */
const roteador = require('./roteador');
const { entregaValidada } = require('./veredito');

module.exports = {
  validar: roteador.validar,
  descobrirTipo: roteador.descobrirTipo,
  entregaValidada,
};
