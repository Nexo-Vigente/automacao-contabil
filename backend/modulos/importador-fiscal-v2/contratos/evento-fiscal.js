'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarEventoFiscal(dados) {
  const indice = Number(dados.indiceNoArquivo);
  if (!Number.isInteger(indice) || indice < 0) throw new Error('IMPORTADOR_V2_EVENTO_INDICE_INVALIDO');
  return congelarProfundo({
    versaoContrato: 'evento-fiscal.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_EVENTO_ID_AUSENTE'),
    arquivoId: exigirTexto(dados.arquivoId, 'IMPORTADOR_V2_EVENTO_ARQUIVO_AUSENTE'),
    sha256: exigirTexto(dados.sha256, 'IMPORTADOR_V2_EVENTO_HASH_AUSENTE'),
    indiceNoArquivo: indice,
    caminhoConteudo: exigirTexto(dados.caminhoConteudo, 'IMPORTADOR_V2_EVENTO_CAMINHO_AUSENTE'),
    tipoDocumento: exigirTexto(dados.tipoDocumento, 'IMPORTADOR_V2_EVENTO_TIPO_DOCUMENTO_AUSENTE'),
    tipo: dados.tipo || null,
    codigo: dados.codigo || null,
    alvo: congelarProfundo({ ...(dados.alvo || {}) }),
    sequencia: dados.sequencia || null,
    protocolo: dados.protocolo || null,
    data: dados.data || null,
    ambiente: dados.ambiente || null,
    homologacao: dados.homologacao || null,
    statusDeclarado: congelarProfundo({ ...(dados.statusDeclarado || {}) }),
    ausencias: congelarProfundo([...(dados.ausencias || [])]),
    avisos: congelarProfundo([...(dados.avisos || [])]),
    evidencia: congelarProfundo({ ...(dados.evidencia || {}) }),
  });
}

module.exports = { criarEventoFiscal };
