'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarDocumentoFiscal(dados) {
  const indice = Number(dados.indiceNoArquivo);
  if (!Number.isInteger(indice) || indice < 0) throw new Error('IMPORTADOR_V2_DOCUMENTO_INDICE_INVALIDO');
  return congelarProfundo({
    versaoContrato: 'documento-fiscal.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_DOCUMENTO_ID_AUSENTE'),
    arquivoId: exigirTexto(dados.arquivoId, 'IMPORTADOR_V2_DOCUMENTO_ARQUIVO_AUSENTE'),
    sha256: exigirTexto(dados.sha256, 'IMPORTADOR_V2_DOCUMENTO_HASH_AUSENTE'),
    indiceNoArquivo: indice,
    caminhoConteudo: exigirTexto(dados.caminhoConteudo, 'IMPORTADOR_V2_DOCUMENTO_CAMINHO_AUSENTE'),
    tipo: exigirTexto(dados.tipo, 'IMPORTADOR_V2_DOCUMENTO_TIPO_AUSENTE'),
    modelo: dados.modelo || null,
    leiaute: dados.leiaute || null,
    provedor: dados.provedor || null,
    identidade: congelarProfundo({ ...(dados.identidade || {}) }),
    emitente: congelarProfundo({ ...(dados.emitente || {}) }),
    destinatario: congelarProfundo({ ...(dados.destinatario || {}) }),
    datas: congelarProfundo({ ...(dados.datas || {}) }),
    valores: congelarProfundo({ ...(dados.valores || {}) }),
    itens: congelarProfundo([...(dados.itens || [])]),
    situacaoDeclarada: dados.situacaoDeclarada || null,
    referencias: congelarProfundo([...(dados.referencias || [])]),
    ausencias: congelarProfundo([...(dados.ausencias || [])]),
    avisos: congelarProfundo([...(dados.avisos || [])]),
    evidencia: congelarProfundo({ ...(dados.evidencia || {}) }),
  });
}

module.exports = { criarDocumentoFiscal };
