'use strict';

const MAX_TENTATIVAS_TRANSITORIAS = 3;

function erroTransitorio(erro) {
  const status = Number(erro?.status) || 0;
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  return /HTTP_(?:408|429|500|502|503|504)|fetch failed|UND_ERR|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|gateway/i
    .test(String(erro?.message || erro || ''));
}

async function executarRequisicaoComRetry({
  transporte, endpoint, corpo, tentativas, deveAbortar,
  maxTentativas = MAX_TENTATIVAS_TRANSITORIAS,
}) {
  let ultimoErro = null;
  for (let numero = 1; numero <= maxTentativas; numero += 1) {
    if (typeof deveAbortar === 'function' && deveAbortar()) {
      const erro = new Error('IMPORTADOR_V2_IMPORTACAO_ABORTADA');
      erro.status = 422;
      throw erro;
    }
    const tentativa = { endpoint, corpo, status: null, numero };
    try {
      const resposta = await transporte.executar({ endpoint, corpo });
      tentativa.status = resposta?.status;
      if (resposta?.status !== 200 && resposta?.status !== 404) {
        const erro = new Error(`IMPORTADOR_V2_SIEG_DOWNLOAD_HTTP_${resposta?.status || 'INVALIDO'}`);
        erro.status = resposta?.status;
        throw erro;
      }
      tentativas.push(tentativa);
      return resposta;
    } catch (erro) {
      ultimoErro = erro;
      tentativa.status = tentativa.status || erro?.status || null;
      tentativa.erro = String(erro?.message || erro);
      tentativas.push(tentativa);
      if (!erroTransitorio(erro) || numero >= maxTentativas) throw erro;
    }
  }
  throw ultimoErro;
}

module.exports = {
  erroTransitorio, executarRequisicaoComRetry, MAX_TENTATIVAS_TRANSITORIAS,
};
