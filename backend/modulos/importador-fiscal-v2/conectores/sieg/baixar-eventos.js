'use strict';

const { filtroCnpj } = require('./consultar-contagem');
const {
  arquivosDaResposta, fingerprintPagina, interromperSePedido, TAKE_MAXIMO, MAX_PAGINAS_PADRAO,
} = require('./baixar-paginas');
const { executarRequisicaoComRetry } = require('./retry');

function inicioDoDiaEvento(valor) {
  const texto = String(valor || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T00:00:00.000` : texto;
}

function fimDoDiaEvento(valor) {
  const texto = String(valor || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T23:59:59.999` : texto;
}

function corpoEventos({ tipo, tipoEvento, cnpj, sentido, inicio, fim, take, skip }) {
  const inicioEvento = inicioDoDiaEvento(inicio);
  const fimEvento = fimDoDiaEvento(fim);
  const corpo = {
    TipoXml: Number(tipo),
    Take: take,
    Skip: skip,
    ...filtroCnpj(cnpj, sentido),
    DataInicioEvento: inicioEvento,
    DataFimEvento: fimEvento,
    DataEmissaoInicio: inicioEvento,
    DataEmissaoFim: fimEvento,
  };
  if (tipoEvento != null && tipoEvento !== '') corpo.TipoEvento = Number(tipoEvento) || tipoEvento;
  return corpo;
}

async function baixarEventos({
  transporte, tipo, tipoEvento, cnpj, sentido, inicio, fim,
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
    const corpo = corpoEventos({ tipo, tipoEvento, cnpj, sentido, inicio, fim, take: tamanhoPagina, skip });
    let resposta;
    let arquivos;
    try {
      resposta = await executarRequisicaoComRetry({
        transporte, endpoint: 'baixar-eventos', corpo, tentativas, deveAbortar,
      });
      arquivos = arquivosDaResposta(resposta);
    } catch (erro) {
      ocorrencias.push({
        codigo: 'SIEG_FALHA_REQUISICAO_EVENTOS', tipo: Number(tipo), tipoEvento: tipoEvento ?? null,
        sentido, skip, erro: String(erro.message || erro),
      });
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
        codigo: 'SIEG_PAGINA_EVENTOS_REPETIDA', tipo: Number(tipo), tipoEvento: tipoEvento ?? null,
        sentido, skip, paginaAnterior: paginasVistas.get(fingerprint), fingerprint,
      });
      break;
    }
    paginasVistas.set(fingerprint, pagina);
    if (arquivos.length < tamanhoPagina) { encerrou = true; break; }
    skip += tamanhoPagina;
  }
  if (!encerrou && tentativas.length >= maxPaginas) {
    ocorrencias.push({ codigo: 'SIEG_LIMITE_PAGINAS_EVENTOS', tipo: Number(tipo), sentido, maxPaginas });
  }
  return { itens, tentativas, ocorrencias, encerrou };
}

module.exports = { baixarEventos, corpoEventos, inicioDoDiaEvento, fimDoDiaEvento };
