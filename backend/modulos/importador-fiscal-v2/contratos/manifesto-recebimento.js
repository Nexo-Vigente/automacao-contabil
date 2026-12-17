'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoRecebimento(dados) {
  const arquivos = Object.freeze([...(dados.arquivos || [])]);
  const totais = { ...dados.totais };
  const soma = totais.unicos + totais.repetidos + totais.rejeitadosTecnicos;
  if (soma !== totais.arquivosBrutos || arquivos.length !== totais.arquivosBrutos) {
    throw new Error(`IMPORTADOR_V2_MANIFESTO_NAO_CONSERVA:${soma}:${totais.arquivosBrutos}:${arquivos.length}`);
  }
  const bytesCalculados = arquivos.reduce((total, item) => total + item.tamanhoBytes, 0);
  if (bytesCalculados !== totais.bytesBrutos) {
    throw new Error(`IMPORTADOR_V2_MANIFESTO_BYTES_DIVERGEM:${bytesCalculados}:${totais.bytesBrutos}`);
  }
  const manifesto = {
    versaoContrato: 'manifesto-recebimento.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_MANIFESTO_ID_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_EMPRESA_AUSENTE'),
    origem: dados.origem || 'manual',
    iniciadoEm: exigirTexto(dados.iniciadoEm, 'IMPORTADOR_V2_MANIFESTO_INICIO_AUSENTE'),
    concluidoEm: exigirTexto(dados.concluidoEm, 'IMPORTADOR_V2_MANIFESTO_FIM_AUSENTE'),
    estado: dados.estado,
    solicitacao: congelarProfundo({ ...dados.solicitacao }),
    totais: congelarProfundo(totais),
    pacotes: congelarProfundo([...(dados.pacotes || [])]),
    coberturas: congelarProfundo([...(dados.coberturas || [])]),
    tentativas: congelarProfundo([...(dados.tentativas || [])]),
    ocorrencias: congelarProfundo([...(dados.ocorrencias || [])]),
    arquivos,
  };
  return congelarProfundo(manifesto);
}

module.exports = { criarManifestoRecebimento };
