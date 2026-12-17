'use strict';

const { criarDocumentoFiscal } = require('../contratos/documento-fiscal');
const { criarEventoFiscal } = require('../contratos/evento-fiscal');
const { criarManifestoNormalizacao } = require('../contratos/manifesto-normalizacao');
const { analisarXml, hashCurto } = require('./xml-util');
const { extrairDocumentos, extrairEventos } = require('./extrair-conteudos');
const { normalizarDocumento } = require('./normalizar-documento');
const { normalizarEvento } = require('./normalizar-evento');

function pendencia(arquivo, identificacao, codigo, detalhe = null, caminhoConteudo = null) {
  return Object.freeze({
    arquivoId: arquivo.id,
    identificacaoTipo: identificacao?.tipo || null,
    codigo,
    detalhe,
    caminhoConteudo,
    sha256: arquivo.sha256 || null,
  });
}

async function normalizarManifesto(recebimento, identificacao, { agora = () => new Date() } = {}) {
  if (recebimento?.versaoContrato !== 'manifesto-recebimento.v1') throw new Error('IMPORTADOR_V2_NORMALIZACAO_RECEBIMENTO_INVALIDO');
  if (identificacao?.versaoContrato !== 'manifesto-identificacao.v1') throw new Error('IMPORTADOR_V2_NORMALIZACAO_IDENTIFICACAO_INVALIDA');
  if (identificacao.manifestoRecebimentoId !== recebimento.id) throw new Error('IMPORTADOR_V2_NORMALIZACAO_MANIFESTOS_DIVERGENTES');
  if (recebimento.tenantId !== identificacao.tenantId || recebimento.empresaId !== identificacao.empresaId) throw new Error('IMPORTADOR_V2_NORMALIZACAO_ESCOPO_DIVERGENTE');

  const iniciadoEm = agora().toISOString();
  const porArquivo = new Map(identificacao.resultados.map((item) => [item.arquivoId, item]));
  const documentos = [];
  const eventos = [];
  const pendencias = [];
  const arquivos = [];

  for (const arquivo of recebimento.arquivos) {
    const identificado = porArquivo.get(arquivo.id);
    const documentoIds = [];
    const eventoIds = [];
    const pendenciaIndices = [];
    if (!identificado) {
      pendenciaIndices.push(pendencias.push(pendencia(arquivo, null, 'IDENTIFICACAO_AUSENTE')) - 1);
    } else if (['desconhecido', 'pendencia'].includes(identificado.classe)) {
      pendenciaIndices.push(pendencias.push(pendencia(arquivo, identificado, identificado.pendencia?.codigo || 'FORMATO_NAO_SUPORTADO', identificado.pendencia?.detalhe || null)) - 1);
    } else {
      try {
        const bytes = await arquivo.lerBytes();
        const { documento, codificacao } = analisarXml(bytes);
        const conteudosDocumento = extrairDocumentos(documento, identificado);
        const conteudosEvento = extrairEventos(documento, identificado);
        for (const conteudo of conteudosDocumento) {
          try {
            const fatos = normalizarDocumento(conteudo.tipo, conteudo.no, {
              protocolo: conteudo.protocolo,
              situacaoDeclaradaForcada: conteudo.situacaoDeclaradaForcada,
            });
            const id = `doc_${hashCurto(`${arquivo.id}|${conteudo.caminhoConteudo}`)}`;
            const canonico = criarDocumentoFiscal({
              ...fatos, id, arquivoId: arquivo.id, sha256: arquivo.sha256,
              indiceNoArquivo: conteudo.indice, caminhoConteudo: conteudo.caminhoConteudo,
              evidencia: { arquivoId: arquivo.id, sha256: arquivo.sha256, caminhoConteudo: conteudo.caminhoConteudo, codificacao },
            });
            documentos.push(canonico);
            documentoIds.push(id);
          } catch (erro) {
            pendenciaIndices.push(pendencias.push(pendencia(arquivo, identificado, 'DOCUMENTO_NORMALIZACAO_FALHOU', String(erro.message || erro), conteudo.caminhoConteudo)) - 1);
          }
        }
        for (const conteudo of conteudosEvento) {
          try {
            const fatos = normalizarEvento(conteudo.no, conteudo.complemento, conteudo.tipoForcado);
            const id = `evt_${hashCurto(`${arquivo.id}|${conteudo.caminhoConteudo}`)}`;
            const canonico = criarEventoFiscal({
              ...fatos, id, arquivoId: arquivo.id, sha256: arquivo.sha256,
              indiceNoArquivo: conteudo.indice, caminhoConteudo: conteudo.caminhoConteudo,
              evidencia: {
                arquivoId: arquivo.id, sha256: arquivo.sha256,
                caminhoConteudo: conteudo.caminhoConteudo, codificacao,
                escopoEvento: arquivo.fonte?.escopoEvento || null,
                janela: arquivo.janela ? { ...arquivo.janela } : null,
              },
            });
            eventos.push(canonico);
            eventoIds.push(id);
          } catch (erro) {
            pendenciaIndices.push(pendencias.push(pendencia(arquivo, identificado, 'EVENTO_NORMALIZACAO_FALHOU', String(erro.message || erro), conteudo.caminhoConteudo)) - 1);
          }
        }
        if (!conteudosDocumento.length && !conteudosEvento.length) {
          pendenciaIndices.push(pendencias.push(pendencia(arquivo, identificado, 'CONTEUDO_SUPORTADO_NAO_EXTRAIDO')) - 1);
        }
      } catch (erro) {
        pendenciaIndices.push(pendencias.push(pendencia(arquivo, identificado, 'ARQUIVO_NORMALIZACAO_FALHOU', String(erro.message || erro))) - 1);
      }
    }
    arquivos.push(Object.freeze({
      arquivoId: arquivo.id,
      documentoIds: Object.freeze(documentoIds),
      eventoIds: Object.freeze(eventoIds),
      pendenciaIndices: Object.freeze(pendenciaIndices),
      quantidadeConteudos: documentoIds.length + eventoIds.length,
    }));
  }

  const totais = { arquivos: arquivos.length, documentos: documentos.length, eventos: eventos.length, pendencias: pendencias.length };
  return criarManifestoNormalizacao({
    id: `norm_${hashCurto(`${recebimento.id}|${identificacao.id}|${iniciadoEm}`)}`,
    manifestoRecebimentoId: recebimento.id,
    manifestoIdentificacaoId: identificacao.id,
    tenantId: recebimento.tenantId,
    empresaId: recebimento.empresaId,
    iniciadoEm,
    concluidoEm: agora().toISOString(),
    totais, arquivos, documentos, eventos, pendencias,
  });
}

module.exports = { normalizarManifesto };
