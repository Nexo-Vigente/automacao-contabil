'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const RESULTADOS = new Set(['unico', 'repetido', 'rejeitado_tecnico']);
const ORIGENS = new Set(['manual', 'sieg']);

function criarArquivoRecebido(dados, lerBytes) {
  const resultado = dados?.resultadoTecnico?.estado;
  if (!RESULTADOS.has(resultado)) throw new Error('IMPORTADOR_V2_ARQUIVO_RESULTADO_INVALIDO');
  const origem = dados.origem || 'manual';
  if (!ORIGENS.has(origem)) throw new Error('IMPORTADOR_V2_ARQUIVO_ORIGEM_INVALIDA');
  if (resultado !== 'rejeitado_tecnico' && !/^[a-f0-9]{64}$/.test(String(dados.sha256 || ''))) {
    throw new Error('IMPORTADOR_V2_ARQUIVO_HASH_INVALIDO');
  }
  if (!Number.isInteger(dados.tamanhoBytes) || dados.tamanhoBytes < 0) {
    throw new Error('IMPORTADOR_V2_ARQUIVO_TAMANHO_INVALIDO');
  }
  const arquivo = {
    versaoContrato: 'arquivo-recebido.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_ARQUIVO_ID_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_EMPRESA_AUSENTE'),
    manifestoId: exigirTexto(dados.manifestoId, 'IMPORTADOR_V2_MANIFESTO_AUSENTE'),
    origem,
    nome: exigirTexto(dados.nome, 'IMPORTADOR_V2_ARQUIVO_NOME_AUSENTE'),
    caminhoRelativo: exigirTexto(dados.caminhoRelativo, 'IMPORTADOR_V2_ARQUIVO_CAMINHO_AUSENTE'),
    mime: exigirTexto(dados.mime, 'IMPORTADOR_V2_ARQUIVO_MIME_AUSENTE'),
    tamanhoBytes: dados.tamanhoBytes,
    sha256: dados.sha256 || null,
    hashEscopo: dados.hashEscopo || 'conteudo_integral',
    posicao: dados.posicao,
    fonte: congelarProfundo({ ...dados.fonte }),
    requisicao: dados.requisicao ? congelarProfundo({ ...dados.requisicao }) : null,
    janela: dados.janela ? congelarProfundo({ ...dados.janela }) : null,
    pagina: Number.isInteger(dados.pagina) ? dados.pagina : null,
    take: Number.isInteger(dados.take) ? dados.take : null,
    skip: Number.isInteger(dados.skip) ? dados.skip : null,
    recebidoEm: exigirTexto(dados.recebidoEm, 'IMPORTADOR_V2_ARQUIVO_DATA_AUSENTE'),
    resultadoTecnico: congelarProfundo({ ...dados.resultadoTecnico }),
    repeticaoDeId: dados.repeticaoDeId || null,
  };
  Object.defineProperty(arquivo, 'lerBytes', {
    enumerable: false,
    configurable: false,
    writable: false,
    value: async () => Buffer.from(await lerBytes()),
  });
  return Object.freeze(arquivo);
}

module.exports = { criarArquivoRecebido, RESULTADOS, ORIGENS };
