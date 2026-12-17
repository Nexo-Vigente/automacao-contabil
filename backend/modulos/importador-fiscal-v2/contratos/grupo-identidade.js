'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const ESTADOS = new Set([
  'unico', 'identidade_parcial', 'repeticao_binaria',
  'representacoes_equivalentes', 'representacoes_complementares', 'conflitante',
]);

function criarGrupoIdentidade(dados) {
  const documentoIds = [...(dados.documentoIds || [])];
  if (!documentoIds.length) throw new Error('IMPORTADOR_V2_IDENTIDADE_GRUPO_VAZIO');
  if (new Set(documentoIds).size !== documentoIds.length) throw new Error('IMPORTADOR_V2_IDENTIDADE_DOCUMENTO_REPETIDO_NO_GRUPO');
  if (!ESTADOS.has(dados.estado)) throw new Error('IMPORTADOR_V2_IDENTIDADE_ESTADO_INVALIDO');
  if (dados.estado === 'conflitante' && !(dados.conflitos || []).length) throw new Error('IMPORTADOR_V2_IDENTIDADE_CONFLITO_SEM_EVIDENCIA');
  return congelarProfundo({
    versaoContrato: 'grupo-identidade.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_IDENTIDADE_ID_AUSENTE'),
    identidadeCanonica: congelarProfundo({ ...(dados.identidadeCanonica || {}) }),
    documentoIds: congelarProfundo(documentoIds),
    quantidadeRepresentacoes: documentoIds.length,
    estado: dados.estado,
    criteriosUniao: congelarProfundo([...(dados.criteriosUniao || [])]),
    repeticoesBinarias: congelarProfundo([...(dados.repeticoesBinarias || [])]),
    valorConsolidadoCentavos: dados.valorConsolidadoCentavos ?? null,
    documentoReferenciaId: dados.documentoReferenciaId || null,
    conflitos: congelarProfundo([...(dados.conflitos || [])]),
    evidencias: congelarProfundo([...(dados.evidencias || [])]),
  });
}

module.exports = { criarGrupoIdentidade, ESTADOS };
