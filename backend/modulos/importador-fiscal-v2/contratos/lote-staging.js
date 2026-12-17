'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const ESTADOS_STAGING = new Set(['bloqueado', 'pronto', 'promovido', 'revertido']);

function criarLoteStaging(dados) {
  if (!ESTADOS_STAGING.has(dados.estado)) throw new Error('IMPORTADOR_V2_STAGING_ESTADO_INVALIDO');
  const bloqueios = [...(dados.bloqueios || [])];
  if (dados.estado === 'bloqueado' && !bloqueios.length) throw new Error('IMPORTADOR_V2_STAGING_BLOQUEADO_SEM_MOTIVO');
  if (dados.estado === 'pronto' && bloqueios.length) throw new Error('IMPORTADOR_V2_STAGING_PRONTO_COM_BLOQUEIO');
  return congelarProfundo({
    versaoContrato: 'lote-staging.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_STAGING_ID_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_STAGING_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_STAGING_EMPRESA_AUSENTE'),
    chaveExecucao: exigirTexto(dados.chaveExecucao, 'IMPORTADOR_V2_STAGING_CHAVE_AUSENTE'),
    manifestoProjecoesId: exigirTexto(dados.manifestoProjecoesId, 'IMPORTADOR_V2_STAGING_MANIFESTO_AUSENTE'),
    payloadHash: exigirTexto(dados.payloadHash, 'IMPORTADOR_V2_STAGING_HASH_AUSENTE'),
    estado: dados.estado,
    bloqueios: congelarProfundo(bloqueios),
    totais: congelarProfundo({ ...(dados.totais || {}) }),
    criadoEm: exigirTexto(dados.criadoEm, 'IMPORTADOR_V2_STAGING_CRIACAO_AUSENTE'),
    atualizadoEm: exigirTexto(dados.atualizadoEm, 'IMPORTADOR_V2_STAGING_ATUALIZACAO_AUSENTE'),
    promocao: dados.promocao ? congelarProfundo({ ...dados.promocao }) : null,
    reversao: dados.reversao ? congelarProfundo({ ...dados.reversao }) : null,
  });
}

module.exports = { criarLoteStaging, ESTADOS_STAGING };
