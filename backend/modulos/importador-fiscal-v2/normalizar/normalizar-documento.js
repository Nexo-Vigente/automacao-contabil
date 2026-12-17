'use strict';

const { normalizarNfe } = require('./adaptadores/nfe');
const { normalizarCfe } = require('./adaptadores/cfe-sat');
const { normalizarCte } = require('./adaptadores/cte');
const { normalizarNfseNacional } = require('./adaptadores/nfse-nacional');
const { normalizarNfseMunicipal } = require('./adaptadores/nfse-municipal');

function normalizarDocumento(tipo, no, contexto = {}) {
  if (tipo === 'nfe' || tipo === 'nfce') return normalizarNfe(no, contexto);
  if (tipo === 'cfe_sat') return normalizarCfe(no, contexto);
  if (tipo === 'cte') return normalizarCte(no, contexto);
  if (tipo === 'nfse_nacional') return normalizarNfseNacional(no, contexto);
  if (tipo === 'nfse_municipal') return normalizarNfseMunicipal(no, contexto);
  throw new Error(`FORMATO_DOCUMENTO_NAO_SUPORTADO:${tipo}`);
}

module.exports = { normalizarDocumento };
