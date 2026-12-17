'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const CLASSES = new Set(['documento', 'evento', 'envelope', 'desconhecido', 'pendencia']);

function criarArquivoIdentificado(dados) {
  if (!CLASSES.has(dados.classe)) throw new Error('IMPORTADOR_V2_IDENTIFICACAO_CLASSE_INVALIDA');
  if (dados.classe === 'pendencia' && !dados.pendencia?.codigo) {
    throw new Error('IMPORTADOR_V2_IDENTIFICACAO_PENDENCIA_SEM_CODIGO');
  }
  return congelarProfundo({
    versaoContrato: 'arquivo-identificado.v1',
    arquivoId: exigirTexto(dados.arquivoId, 'IMPORTADOR_V2_IDENTIFICACAO_ARQUIVO_AUSENTE'),
    manifestoRecebimentoId: exigirTexto(dados.manifestoRecebimentoId, 'IMPORTADOR_V2_IDENTIFICACAO_MANIFESTO_AUSENTE'),
    sha256: dados.sha256 || null,
    nome: exigirTexto(dados.nome, 'IMPORTADOR_V2_IDENTIFICACAO_NOME_AUSENTE'),
    caminhoRelativo: exigirTexto(dados.caminhoRelativo, 'IMPORTADOR_V2_IDENTIFICACAO_CAMINHO_AUSENTE'),
    origem: exigirTexto(dados.origem, 'IMPORTADOR_V2_IDENTIFICACAO_ORIGEM_AUSENTE'),
    classe: dados.classe,
    tipo: exigirTexto(dados.tipo, 'IMPORTADOR_V2_IDENTIFICACAO_TIPO_AUSENTE'),
    formato: dados.formato || null,
    modelo: dados.modelo || null,
    raiz: dados.raiz ? congelarProfundo({ ...dados.raiz }) : null,
    conteudos: congelarProfundo({ ...(dados.conteudos || {}) }),
    evidencias: congelarProfundo([...(dados.evidencias || [])]),
    pendencia: dados.pendencia ? congelarProfundo({ ...dados.pendencia }) : null,
  });
}

module.exports = { criarArquivoIdentificado, CLASSES };
