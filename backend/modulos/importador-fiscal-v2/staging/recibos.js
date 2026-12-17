'use strict';

const crypto = require('crypto');
const { criarReciboPromocao } = require('../contratos/recibo-promocao');

const DESTINO_SOMBRA = 'fat_import_v2_resultado_sombra';

function idRecibo(stagingId, acao, payloadHash) {
  return `rcb_${crypto.createHash('sha256').update(`${stagingId}|${acao}|${payloadHash}`).digest('hex').slice(0, 24)}`;
}

function reciboPromocao(staging, executadoEm) {
  return criarReciboPromocao({
    id: idRecibo(staging.id, 'promocao', staging.payloadHash),
    stagingId: staging.id,
    payloadHash: staging.payloadHash,
    acao: 'promocao',
    resultado: 'aplicado',
    executadoEm,
    destino: DESTINO_SOMBRA,
    detalhes: { tenantId: staging.tenantId, empresaId: staging.empresaId },
  });
}

function reciboReversao(staging, executadoEm) {
  return criarReciboPromocao({
    id: idRecibo(staging.id, 'reversao', staging.payloadHash),
    stagingId: staging.id,
    payloadHash: staging.payloadHash,
    acao: 'reversao',
    resultado: 'revertido',
    executadoEm,
    destino: DESTINO_SOMBRA,
    detalhes: { tenantId: staging.tenantId, empresaId: staging.empresaId },
  });
}

module.exports = { DESTINO_SOMBRA, reciboPromocao, reciboReversao };
