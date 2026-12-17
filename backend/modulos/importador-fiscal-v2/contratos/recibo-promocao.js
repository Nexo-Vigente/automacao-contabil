'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarReciboPromocao(dados) {
  if (!['promocao', 'reversao'].includes(dados.acao)) throw new Error('IMPORTADOR_V2_RECIBO_ACAO_INVALIDA');
  if (!['aplicado', 'revertido'].includes(dados.resultado)) throw new Error('IMPORTADOR_V2_RECIBO_RESULTADO_INVALIDO');
  return congelarProfundo({
    versaoContrato: 'recibo-promocao.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_RECIBO_ID_AUSENTE'),
    stagingId: exigirTexto(dados.stagingId, 'IMPORTADOR_V2_RECIBO_STAGING_AUSENTE'),
    payloadHash: exigirTexto(dados.payloadHash, 'IMPORTADOR_V2_RECIBO_HASH_AUSENTE'),
    acao: dados.acao,
    resultado: dados.resultado,
    executadoEm: exigirTexto(dados.executadoEm, 'IMPORTADOR_V2_RECIBO_DATA_AUSENTE'),
    destino: exigirTexto(dados.destino, 'IMPORTADOR_V2_RECIBO_DESTINO_AUSENTE'),
    detalhes: congelarProfundo({ ...(dados.detalhes || {}) }),
  });
}

module.exports = { criarReciboPromocao };
