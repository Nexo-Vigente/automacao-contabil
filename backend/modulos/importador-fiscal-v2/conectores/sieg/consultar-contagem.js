'use strict';

const TIPOS = Object.freeze({ 1: 'NFe', 2: 'CTe', 3: 'NFSe', 4: 'NFCe', 5: 'CFe' });
const { executarRequisicaoComRetry } = require('./retry');

function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

function inicioDoDiaSieg(valor) {
  const texto = String(valor || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T00:00:00.000` : texto;
}

function fimDoDiaSieg(valor) {
  const texto = String(valor || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T23:59:59.999` : texto;
}

function periodoContagemSieg(inicio, fim) {
  return { inicio: inicioDoDiaSieg(inicio), fim: fimDoDiaSieg(fim) };
}

function filtroCnpj(cnpj, sentido) {
  const documento = somenteDigitos(cnpj);
  if (documento.length !== 14) throw new Error('IMPORTADOR_V2_SIEG_CNPJ_INVALIDO');
  if (!['saida', 'entrada'].includes(sentido)) throw new Error('IMPORTADOR_V2_SIEG_SENTIDO_INVALIDO');
  return sentido === 'entrada' ? { CnpjDest: documento } : { CnpjEmit: documento };
}

function corpoContagem({ cnpj, sentido, inicio, fim }) {
  const periodo = periodoContagemSieg(inicio, fim);
  return {
    ...filtroCnpj(cnpj, sentido),
    DataEmissaoInicio: periodo.inicio,
    DataEmissaoFim: periodo.fim,
  };
}

function normalizarContagens(resposta) {
  if (resposta?.status === 404) return Object.fromEntries(Object.values(TIPOS).map((nome) => [nome, 0]));
  if (resposta?.status !== 200) {
    const erro = new Error(`IMPORTADOR_V2_SIEG_CONTAGEM_HTTP_${resposta?.status || 'INVALIDO'}`);
    erro.status = resposta?.status;
    throw erro;
  }
  const dados = resposta.dados?.Data || resposta.dados?.data || resposta.dados || {};
  return Object.fromEntries(Object.values(TIPOS).map((nome) => {
    const valor = Number(dados[nome] ?? dados[nome.toLowerCase()] ?? 0);
    return [nome, Number.isFinite(valor) && valor > 0 ? Math.trunc(valor) : 0];
  }));
}

async function consultarContagem({ transporte, cnpj, sentido, inicio, fim }) {
  if (!transporte || typeof transporte.executar !== 'function') {
    throw new Error('IMPORTADOR_V2_SIEG_TRANSPORTE_AUSENTE');
  }
  const corpo = corpoContagem({ cnpj, sentido, inicio, fim });
  const tentativas = [];
  try {
    const resposta = await executarRequisicaoComRetry({
      transporte, endpoint: 'contar-xmls', corpo, tentativas,
    });
    return { contagens: normalizarContagens(resposta), tentativa: tentativas[tentativas.length - 1], tentativas };
  } catch (erro) {
    erro.tentativaSieg = tentativas[tentativas.length - 1] || { endpoint: 'contar-xmls', corpo, erro: String(erro.message || erro) };
    erro.tentativasSieg = tentativas;
    throw erro;
  }
}

module.exports = {
  TIPOS, filtroCnpj, corpoContagem, normalizarContagens, consultarContagem,
};
