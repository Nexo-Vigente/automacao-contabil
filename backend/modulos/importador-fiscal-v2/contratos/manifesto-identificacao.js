'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoIdentificacao(dados) {
  const resultados = Object.freeze([...(dados.resultados || [])]);
  const totais = { ...dados.totais };
  const somaClasses = totais.documentos + totais.eventos + totais.envelopes
    + totais.desconhecidos + totais.pendencias;
  if (resultados.length !== totais.arquivos || somaClasses !== totais.arquivos) {
    throw new Error(`IMPORTADOR_V2_IDENTIFICACAO_NAO_CONSERVA:${resultados.length}:${somaClasses}:${totais.arquivos}`);
  }
  return congelarProfundo({
    versaoContrato: 'manifesto-identificacao.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_IDENTIFICACAO_ID_AUSENTE'),
    manifestoRecebimentoId: exigirTexto(dados.manifestoRecebimentoId, 'IMPORTADOR_V2_IDENTIFICACAO_MANIFESTO_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_EMPRESA_AUSENTE'),
    iniciadoEm: exigirTexto(dados.iniciadoEm, 'IMPORTADOR_V2_IDENTIFICACAO_INICIO_AUSENTE'),
    concluidoEm: exigirTexto(dados.concluidoEm, 'IMPORTADOR_V2_IDENTIFICACAO_FIM_AUSENTE'),
    estado: dados.estado,
    totais: congelarProfundo(totais),
    resultados,
  });
}

module.exports = { criarManifestoIdentificacao };
