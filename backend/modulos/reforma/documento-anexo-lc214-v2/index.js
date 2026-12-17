/**
 * Anexo LC 214 — folhas do artigo no PDF Reforma (design do escritório).
 * Ordem no pacote: cliente → Anexo LC 214 → Auditoria.
 */
'use strict';

const hub = require('./hub');
const montar = require('./montar');
const lei = require('./lei-lc214-texto');
const blocosAtivos = require('./blocos-ativos');

module.exports = {
  montarAnexo: hub.montarAnexo,
  montarPaginas: montar.montarPaginas,
  idsAtivos: montar.idsAtivos,
  listarBlocos: montar.listarBlocos,
  artigosDoCliente: lei.artigosDoCliente,
  cardsPorAtividade: lei.cardsPorAtividade,
  carregarTextosArtigos: lei.carregarTextosArtigos,
  blocosAtivos,
};
