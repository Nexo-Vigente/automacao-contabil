'use strict';

const crypto = require('crypto');
const { filtroCnpj } = require('./consultar-contagem');
const {
  erroTransitorio, executarRequisicaoComRetry, MAX_TENTATIVAS_TRANSITORIAS,
} = require('./retry');

const TAKE_MAXIMO = 50;
const MAX_PAGINAS_PADRAO = 10000;

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function corpoDocumentos({ tipo, cnpj, sentido, inicio, fim, take, skip }) {
  return {
    TipoXml: Number(tipo),
    Take: take,
    Skip: skip,
    ...filtroCnpj(cnpj, sentido),
    DataEmissaoInicio: inicio,
    DataEmissaoFim: fim,
  };
}

function normalizarArquivo(item, indice) {
  if (Buffer.isBuffer(item)) return { nome: `arquivo_${indice + 1}.xml`, bytes: Buffer.from(item) };
  const nome = String(item?.nome || item?.name || `arquivo_${indice + 1}.xml`);
  if (Buffer.isBuffer(item?.bytes)) return { nome, bytes: Buffer.from(item.bytes) };
  if (typeof item?.xml === 'string') return { nome, bytes: Buffer.from(item.xml, 'utf8') };
  if (typeof item?.conteudo === 'string') return { nome, bytes: Buffer.from(item.conteudo, 'utf8') };
  return { nome, bytes: null, erro: 'SIEG_ITEM_SEM_BYTES' };
}

function arquivosDaResposta(resposta) {
  if (resposta?.status === 404) return [];
  if (resposta?.status !== 200) {
    const erro = new Error(`IMPORTADOR_V2_SIEG_DOWNLOAD_HTTP_${resposta?.status || 'INVALIDO'}`);
    erro.status = resposta?.status;
    throw erro;
  }
  if (!Array.isArray(resposta.arquivos)) throw new Error('IMPORTADOR_V2_SIEG_RESPOSTA_SEM_ARQUIVOS');
  return resposta.arquivos.map(normalizarArquivo);
}

function fingerprintPagina(arquivos) {
  return sha256(Buffer.from(arquivos.map((item) => item.bytes ? sha256(item.bytes) : `erro:${item.nome}`).join('|')));
}

function interromperSePedido(deveAbortar) {
  if (typeof deveAbortar === 'function' && deveAbortar()) {
    const erro = new Error('IMPORTADOR_V2_IMPORTACAO_ABORTADA');
    erro.status = 422;
    throw erro;
  }
}

async function baixarPaginas({
  transporte, tipo, cnpj, sentido, inicio, fim, esperado = 0,
  take = TAKE_MAXIMO, maxPaginas = MAX_PAGINAS_PADRAO,
  observar = null, deveAbortar = null,
}) {
  const tamanhoPagina = Math.min(Math.max(1, Number(take) || TAKE_MAXIMO), TAKE_MAXIMO);
  const itens = [];
  const tentativas = [];
  const ocorrencias = [];
  const paginasVistas = new Map();
  let skip = 0;
  let encerrou = false;

  for (let pagina = 0; pagina < maxPaginas; pagina += 1) {
    interromperSePedido(deveAbortar);
    if (typeof observar === 'function') {
      observar({ quando: 'antes', pagina: pagina + 1, recebidos: itens.length });
    }
    const corpo = corpoDocumentos({ tipo, cnpj, sentido, inicio, fim, take: tamanhoPagina, skip });
    if (Object.hasOwn(corpo, 'BaixarEventos')) throw new Error('IMPORTADOR_V2_SIEG_NORMAL_COM_EVENTOS');
    let resposta;
    let arquivos;
    try {
      resposta = await executarRequisicaoComRetry({
        transporte, endpoint: 'baixar-xmls', corpo, tentativas, deveAbortar,
      });
      arquivos = arquivosDaResposta(resposta);
    } catch (erro) {
      ocorrencias.push({ codigo: 'SIEG_FALHA_REQUISICAO', tipo: Number(tipo), sentido, skip, erro: String(erro.message || erro) });
      break;
    }
    const fingerprint = fingerprintPagina(arquivos);
    Object.assign(tentativas[tentativas.length - 1], { arquivos: arquivos.length, fingerprint });
    arquivos.forEach((arquivo, indice) => itens.push({ arquivo, pagina, take: tamanhoPagina, skip, indice }));
    if (typeof observar === 'function') {
      observar({ quando: 'depois', pagina: pagina + 1, recebidos: itens.length, nestaPagina: arquivos.length });
    }

    if (arquivos.length === 0) { encerrou = true; break; }
    if (paginasVistas.has(fingerprint)) {
      ocorrencias.push({
        codigo: 'SIEG_PAGINA_REPETIDA', tipo: Number(tipo), sentido,
        skip, paginaAnterior: paginasVistas.get(fingerprint), fingerprint,
      });
      break;
    }
    paginasVistas.set(fingerprint, pagina);
    if (arquivos.length < tamanhoPagina) { encerrou = true; break; }
    skip += tamanhoPagina;
  }

  if (!encerrou && tentativas.length >= maxPaginas) {
    ocorrencias.push({ codigo: 'SIEG_LIMITE_PAGINAS', tipo: Number(tipo), sentido, maxPaginas });
  }

  const hashes = itens.filter((item) => item.arquivo.bytes).map((item) => sha256(item.arquivo.bytes));
  const unicos = new Set(hashes).size;
  const rejeitadosTecnicos = itens.length - hashes.length;
  const esperadoInteiro = Math.max(0, Math.trunc(Number(esperado) || 0));
  const cobertura = {
    esperado: esperadoInteiro,
    recebidosBrutos: itens.length,
    unicos,
    repetidos: hashes.length - unicos,
    rejeitadosTecnicos,
    ausentes: Math.max(0, esperadoInteiro - unicos),
    excedentes: Math.max(0, unicos - esperadoInteiro),
    encerrou,
  };
  if (cobertura.ausentes || cobertura.excedentes) {
    ocorrencias.push({ codigo: 'SIEG_CONTAGEM_DIVERGENTE', tipo: Number(tipo), sentido, ...cobertura });
  }
  return { itens, tentativas, ocorrencias, cobertura };
}

module.exports = {
  baixarPaginas, corpoDocumentos, arquivosDaResposta, fingerprintPagina,
  interromperSePedido, erroTransitorio, executarRequisicaoComRetry,
  TAKE_MAXIMO, MAX_PAGINAS_PADRAO, MAX_TENTATIVAS_TRANSITORIAS,
};
