'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoIdentidades(dados) {
  const documentos = [...(dados.documentos || [])];
  const grupos = [...(dados.grupos || [])];
  const eventos = [...(dados.eventos || [])];
  const pendencias = [...(dados.pendencias || [])];
  const ids = grupos.flatMap((grupo) => grupo.documentoIds);
  const documentoIds = new Set(documentos.map((item) => item.id));
  if (documentos.length !== Number(dados.totais?.documentos)) throw new Error('IMPORTADOR_V2_IDENTIDADES_DOCUMENTOS_AUSENTES');
  if (documentoIds.size !== documentos.length) throw new Error('IMPORTADOR_V2_IDENTIDADES_DOCUMENTO_CANONICO_REPETIDO');
  if (ids.some((id) => !documentoIds.has(id))) throw new Error('IMPORTADOR_V2_IDENTIDADES_DOCUMENTO_CANONICO_NAO_ENCONTRADO');
  if (ids.length !== Number(dados.totais?.documentos)) throw new Error('IMPORTADOR_V2_IDENTIDADES_DOCUMENTOS_NAO_FECHAM');
  if (new Set(ids).size !== ids.length) throw new Error('IMPORTADOR_V2_IDENTIDADES_DOCUMENTO_EM_DOIS_GRUPOS');
  if (grupos.length !== Number(dados.totais?.grupos)) throw new Error('IMPORTADOR_V2_IDENTIDADES_GRUPOS_NAO_FECHAM');
  if (eventos.length !== Number(dados.totais?.eventos)) throw new Error('IMPORTADOR_V2_IDENTIDADES_EVENTOS_NAO_FECHAM');
  if (pendencias.length !== Number(dados.totais?.pendencias)) throw new Error('IMPORTADOR_V2_IDENTIDADES_PENDENCIAS_NAO_FECHAM');
  return congelarProfundo({
    versaoContrato: 'manifesto-identidades.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_IDENTIDADES_ID_AUSENTE'),
    manifestoNormalizacaoId: exigirTexto(dados.manifestoNormalizacaoId, 'IMPORTADOR_V2_IDENTIDADES_NORMALIZACAO_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_IDENTIDADES_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_IDENTIDADES_EMPRESA_AUSENTE'),
    iniciadoEm: exigirTexto(dados.iniciadoEm, 'IMPORTADOR_V2_IDENTIDADES_INICIO_AUSENTE'),
    concluidoEm: exigirTexto(dados.concluidoEm, 'IMPORTADOR_V2_IDENTIDADES_FIM_AUSENTE'),
    estado: Number(dados.totais?.conflitantes) > 0 || pendencias.length ? 'com_pendencias' : 'completo',
    totais: congelarProfundo({ ...dados.totais }),
    documentos: congelarProfundo(documentos),
    grupos: congelarProfundo(grupos),
    eventos: congelarProfundo(eventos),
    pendencias: congelarProfundo(pendencias),
  });
}

module.exports = { criarManifestoIdentidades };
