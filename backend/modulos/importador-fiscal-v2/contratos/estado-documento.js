'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const ESTADOS_DOCUMENTO = new Set([
  'ativo', 'cancelado', 'substituido', 'devolvido_total',
  'devolvido_parcial', 'conflitante', 'pendente',
]);

function criarEstadoDocumento(dados) {
  if (!ESTADOS_DOCUMENTO.has(dados.estado)) throw new Error('IMPORTADOR_V2_ESTADO_DOCUMENTO_INVALIDO');
  const evidencias = [...(dados.evidencias || [])];
  const pendencias = [...(dados.pendencias || [])];
  if (dados.estado === 'ativo' && dados.coberturaEventos?.estado !== 'completa') {
    throw new Error('IMPORTADOR_V2_ESTADO_ATIVO_SEM_COBERTURA_COMPLETA');
  }
  if (dados.estado === 'pendente' && !pendencias.length) throw new Error('IMPORTADOR_V2_ESTADO_PENDENTE_SEM_MOTIVO');
  if (!['ativo', 'pendente'].includes(dados.estado) && !evidencias.length) {
    throw new Error('IMPORTADOR_V2_ESTADO_SEM_EVIDENCIA');
  }
  return congelarProfundo({
    versaoContrato: 'estado-documento.v1',
    grupoId: exigirTexto(dados.grupoId, 'IMPORTADOR_V2_ESTADO_GRUPO_AUSENTE'),
    estado: dados.estado,
    regra: exigirTexto(dados.regra, 'IMPORTADOR_V2_ESTADO_REGRA_AUSENTE'),
    versaoRegra: 'eventos-v1',
    valorDocumentoCentavos: dados.valorDocumentoCentavos ?? null,
    valorDevolvidoCentavos: dados.valorDevolvidoCentavos ?? null,
    eventoIds: congelarProfundo([...(dados.eventoIds || [])]),
    grupoIdsRelacionados: congelarProfundo([...(dados.grupoIdsRelacionados || [])]),
    coberturaEventos: congelarProfundo({ ...(dados.coberturaEventos || {}) }),
    evidencias: congelarProfundo(evidencias),
    pendencias: congelarProfundo(pendencias),
  });
}

module.exports = { criarEstadoDocumento, ESTADOS_DOCUMENTO };
