'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoEstados(dados) {
  const estados = [...(dados.estados || [])];
  const eventos = [...(dados.eventos || [])];
  const eventosPendentes = [...(dados.eventosPendentes || [])];
  const eventosForaEscopo = [...(dados.eventosForaEscopo || [])];
  const pendencias = [...(dados.pendencias || [])];
  const relacoesExternas = [...(dados.relacoesExternas || [])];
  if (estados.length !== Number(dados.totais?.grupos)) throw new Error('IMPORTADOR_V2_ESTADOS_GRUPOS_NAO_FECHAM');
  if (new Set(estados.map((item) => item.grupoId)).size !== estados.length) throw new Error('IMPORTADOR_V2_ESTADOS_GRUPO_REPETIDO');
  if (eventos.length !== Number(dados.totais?.eventosCanonicos)) throw new Error('IMPORTADOR_V2_ESTADOS_EVENTOS_NAO_FECHAM');
  if (eventosPendentes.length !== Number(dados.totais?.eventosPendentes)) throw new Error('IMPORTADOR_V2_ESTADOS_EVENTOS_PENDENTES_NAO_FECHAM');
  if (eventosForaEscopo.length !== Number(dados.totais?.eventosForaEscopo || 0)) throw new Error('IMPORTADOR_V2_ESTADOS_EVENTOS_FORA_ESCOPO_NAO_FECHAM');
  return congelarProfundo({
    versaoContrato: 'manifesto-estados.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_ESTADOS_ID_AUSENTE'),
    manifestoIdentidadesId: exigirTexto(dados.manifestoIdentidadesId, 'IMPORTADOR_V2_ESTADOS_IDENTIDADES_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_ESTADOS_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_ESTADOS_EMPRESA_AUSENTE'),
    iniciadoEm: exigirTexto(dados.iniciadoEm, 'IMPORTADOR_V2_ESTADOS_INICIO_AUSENTE'),
    concluidoEm: exigirTexto(dados.concluidoEm, 'IMPORTADOR_V2_ESTADOS_FIM_AUSENTE'),
    estado: eventosPendentes.length || pendencias.length || estados.some((item) => ['pendente', 'conflitante'].includes(item.estado)) ? 'com_pendencias' : 'completo',
    coberturaEventos: congelarProfundo({ ...(dados.coberturaEventos || {}) }),
    totais: congelarProfundo({ ...dados.totais }),
    estados: congelarProfundo(estados),
    eventos: congelarProfundo(eventos),
    eventosPendentes: congelarProfundo(eventosPendentes),
    eventosForaEscopo: congelarProfundo(eventosForaEscopo),
    relacoesExternas: congelarProfundo(relacoesExternas),
    pendencias: congelarProfundo(pendencias),
  });
}

module.exports = { criarManifestoEstados };
