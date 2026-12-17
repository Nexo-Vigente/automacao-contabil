'use strict';

const { carregarDocumentos } = require('./carregar-documentos');
const { normalizarDocumento } = require('./normalizar-documento');
const { agregarPeriodo, recortarPeriodo } = require('./agregar-periodo');
const { paraMotorV3 } = require('./ponte-motor-v3');
const { agregarEmissao } = require('./agregar-emissao');
const { agregarTomadores } = require('./agregar-tomadores');
const { agregarFornecedores } = require('./agregar-fornecedores');
const { agregarSegregacaoIcms, classificacaoIcms } = require('./agregar-segregacao-icms');
const { agregarTributosDocumentais } = require('./agregar-tributos-documentais');
const perfilCnpj = require('./perfil-cnpj');
const { classificarNaturezaOperacao } = require('./natureza-operacao');
const { reconciliarDocumento } = require('./financeiro/reconciliar-documento');
const { ratearCentavos } = require('./financeiro/ratear-centavos');

async function carregarPeriodo(opcoes = {}) {
  const carga = await carregarDocumentos(opcoes);
  return Object.freeze({
    tenantSlug: carga.tenantSlug,
    periodo: agregarPeriodo(carga),
  });
}

module.exports = {
  carregarPeriodo,
  carregarDocumentos,
  normalizarDocumento,
  agregarPeriodo,
  recortarPeriodo,
  paraMotorV3,
  agregarEmissao,
  agregarTomadores,
  agregarFornecedores,
  agregarSegregacaoIcms,
  classificacaoIcms,
  agregarTributosDocumentais,
  classificarNaturezaOperacao,
  reconciliarDocumento,
  ratearCentavos,
  ...perfilCnpj,
};
