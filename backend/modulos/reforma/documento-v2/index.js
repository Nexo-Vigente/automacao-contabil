/**
 * Reforma PDF v2 — API pública (código novo).
 * Legado: ../reforma-documento.service.js (não editar para o PDF novo).
 */
'use strict';

const { listarBlocos, montarHtml, montarPdf, REGISTRO, idsAtivos } = require('./montar');
const hub = require('./hub');
const blocosAtivos = require('./blocos-ativos');
const dadosV2 = require('./dados-v2');

module.exports = {
  listarBlocos,
  montarHtml,
  montarPdf,
  REGISTRO,
  idsAtivos,
  blocosAtivos,
  gerarDocumentoPdf: hub.gerarDocumentoPdf,
  gerarDocumentoHtml: hub.gerarDocumentoHtml,
  usarV2: hub.usarV2,
  dadosV2,
};
