'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoNormalizacao(dados) {
  const arquivos = [...(dados.arquivos || [])];
  const documentos = [...(dados.documentos || [])];
  const eventos = [...(dados.eventos || [])];
  const pendencias = [...(dados.pendencias || [])];
  if (arquivos.length !== Number(dados.totais?.arquivos)) throw new Error('IMPORTADOR_V2_NORMALIZACAO_ARQUIVOS_NAO_FECHAM');
  if (documentos.length !== Number(dados.totais?.documentos)) throw new Error('IMPORTADOR_V2_NORMALIZACAO_DOCUMENTOS_NAO_FECHAM');
  if (eventos.length !== Number(dados.totais?.eventos)) throw new Error('IMPORTADOR_V2_NORMALIZACAO_EVENTOS_NAO_FECHAM');
  if (pendencias.length !== Number(dados.totais?.pendencias)) throw new Error('IMPORTADOR_V2_NORMALIZACAO_PENDENCIAS_NAO_FECHAM');
  return congelarProfundo({
    versaoContrato: 'manifesto-normalizacao.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_NORMALIZACAO_ID_AUSENTE'),
    manifestoRecebimentoId: exigirTexto(dados.manifestoRecebimentoId, 'IMPORTADOR_V2_NORMALIZACAO_RECEBIMENTO_AUSENTE'),
    manifestoIdentificacaoId: exigirTexto(dados.manifestoIdentificacaoId, 'IMPORTADOR_V2_NORMALIZACAO_IDENTIFICACAO_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_NORMALIZACAO_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_NORMALIZACAO_EMPRESA_AUSENTE'),
    iniciadoEm: exigirTexto(dados.iniciadoEm, 'IMPORTADOR_V2_NORMALIZACAO_INICIO_AUSENTE'),
    concluidoEm: exigirTexto(dados.concluidoEm, 'IMPORTADOR_V2_NORMALIZACAO_FIM_AUSENTE'),
    estado: pendencias.length ? 'com_pendencias' : 'completo',
    totais: congelarProfundo({ ...dados.totais }),
    arquivos: congelarProfundo(arquivos),
    documentos: congelarProfundo(documentos),
    eventos: congelarProfundo(eventos),
    pendencias: congelarProfundo(pendencias),
  });
}

module.exports = { criarManifestoNormalizacao };
