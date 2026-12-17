/**
 * DEFIS — consulta, preparação automática e transmissão Serpro.
 */
const empresasService = require('../../services/empresas.service');
const integraContador = require('./fiscal/integra-contador.service');
const { montarRascunhoDefis } = require('../../utils/defisCalculo');
const { buildDefisTransmissaoPayload } = require('../../utils/defisPayload');
const { getConfig, onlyDigits } = require('./fiscal/serpro-config');

async function assertEmpresa(userId, empresaId) {
  return empresasService.buscarPorId(empresaId, userId);
}

function assertSerproReady() {
  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) {
    const err = new Error('Integração Serpro não configurada.');
    err.status = 503;
    throw err;
  }
}

function anoBaseSugerido() {
  return new Date().getFullYear() - 1;
}

async function obterPainel(userId, empresaId, anoCalendarioParam) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  assertSerproReady();

  const filtroAno = anoCalendarioParam
    ? onlyDigits(String(anoCalendarioParam)).slice(0, 4)
    : null;

  const lista = await integraContador
    .listarDeclaracoesDefis(empresa.cnpj, filtroAno || '')
    .catch((err) => ({
      mock: false,
      declaracoes: [],
      declaracoesTodas: [],
      anosDisponiveis: [],
      erro: err.message,
    }));

  const declaracoes = (lista.declaracoesTodas || lista.declaracoes || []).sort((a, b) => {
    const anoDiff = Number(b.anoCalendario || 0) - Number(a.anoCalendario || 0);
    if (anoDiff !== 0) return anoDiff;
    return String(b.dataHoraTransmissao || '').localeCompare(String(a.dataHoraTransmissao || ''));
  });

  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    mock: !!lista.mock,
    declaracoes,
    listaErro: lista.erro || null,
    jaTransmitida: declaracoes.length > 0,
  };
}

async function preparar(userId, empresaId, anoCalendarioParam) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  assertSerproReady();

  const ano = onlyDigits(String(anoCalendarioParam || anoBaseSugerido())).slice(0, 4);
  const rascunho = await montarRascunhoDefis(userId, empresa, ano);
  const painel = await obterPainel(userId, empresaId, ano);

  let payloadSerpro = null;
  let payloadErro = null;
  try {
    payloadSerpro = buildDefisTransmissaoPayload(rascunho);
  } catch (err) {
    payloadErro = err.message;
  }

  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    uf: empresa.uf,
    municipio: empresa.municipio,
    anoCalendario: Number(ano),
    rascunho,
    payloadSerpro,
    payloadErro,
    painelResumo: {
      jaTransmitida: painel?.jaTransmitida,
      declaracoes: painel?.declaracoes || [],
    },
  };
}

async function consultarDocumentos(userId, empresaId, { anoCalendario, numeroDeclaracao }) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  assertSerproReady();

  let resp;
  if (numeroDeclaracao) {
    resp = await integraContador.consultarDefisReciboPorNumero(empresa.cnpj, numeroDeclaracao);
  } else if (anoCalendario) {
    resp = await integraContador.consultarUltimaDefisRecibo(empresa.cnpj, anoCalendario);
  } else {
    const err = new Error('Informe anoCalendario ou numeroDeclaracao.');
    err.status = 400;
    throw err;
  }

  return {
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    mock: !!resp.mock,
    numeroDeclaracao: resp.numeroDeclaracao,
    anoCalendario: resp.anoCalendario,
    recibo: resp.recibo,
    declaracao: resp.declaracao,
    mensagens: resp.mensagens || [],
  };
}

async function transmitir(userId, empresaId, body) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  assertSerproReady();

  const payload = buildDefisTransmissaoPayload(body?.rascunho || body || {});
  const resp = await integraContador.transmitirDefis(empresa.cnpj, payload);

  return {
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    mock: !!resp.mock,
    transmitido: true,
    anoCalendario: payload.ano,
    numeroDeclaracao: resp.numeroDeclaracao,
    recibo: resp.recibo,
    declaracao: resp.declaracao,
    mensagens: resp.mensagens || [],
    transmitidoEm: resp.transmitidoEm,
  };
}

module.exports = {
  obterPainel,
  preparar,
  consultarDocumentos,
  transmitir,
  anoBaseSugerido,
};
