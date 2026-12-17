/**
 * Reforma PDF Auditoria v2 — capítulo gaps/mapa (páginas separadas).
 * Não misturar blocos no PDF cliente H1…C4; anexa após com page-break.
 */
'use strict';

const hub = require('./hub');
const montar = require('./montar');
const blocosAtivos = require('./blocos-ativos');

module.exports = {
  montarAnexo: hub.montarAnexo,
  montarPaginas: montar.montarPaginas,
  idsAtivos: montar.idsAtivos,
  listarBlocos: montar.listarBlocos,
  blocosAtivos,
};
