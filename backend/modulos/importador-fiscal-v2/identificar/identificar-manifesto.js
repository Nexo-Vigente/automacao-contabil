'use strict';

const crypto = require('crypto');
const { criarArquivoIdentificado } = require('../contratos/arquivo-identificado');
const { criarManifestoIdentificacao } = require('../contratos/manifesto-identificacao');
const { identificarXml } = require('./identificar-xml');

const slug = (valor) => crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 20);

async function identificarManifesto(manifesto, { agora = () => new Date() } = {}) {
  if (!manifesto || manifesto.versaoContrato !== 'manifesto-recebimento.v1' || !Array.isArray(manifesto.arquivos)) {
    throw new Error('IMPORTADOR_V2_MANIFESTO_RECEBIMENTO_INVALIDO');
  }
  const iniciadoEm = agora().toISOString();
  const resultados = [];
  for (const arquivo of manifesto.arquivos) {
    let identificacao;
    if (arquivo.resultadoTecnico.estado === 'rejeitado_tecnico') {
      identificacao = {
        classe: 'pendencia', tipo: 'recebimento_rejeitado', formato: null, modelo: null,
        raiz: null, conteudos: {}, evidencias: [],
        pendencia: { codigo: arquivo.resultadoTecnico.codigo, detalhe: arquivo.resultadoTecnico.detalhe || null },
      };
    } else {
      try {
        identificacao = identificarXml(await arquivo.lerBytes());
      } catch (erro) {
        identificacao = {
          classe: 'pendencia', tipo: 'leitura_falhou', formato: null, modelo: null,
          raiz: null, conteudos: {}, evidencias: [],
          pendencia: { codigo: 'LEITURA_FALHOU', detalhe: String(erro.message || erro) },
        };
      }
    }
    resultados.push(criarArquivoIdentificado({
      arquivoId: arquivo.id,
      manifestoRecebimentoId: manifesto.id,
      sha256: arquivo.sha256,
      nome: arquivo.nome,
      caminhoRelativo: arquivo.caminhoRelativo,
      origem: arquivo.origem,
      ...identificacao,
    }));
  }
  const contarClasse = (classe) => resultados.filter((item) => item.classe === classe).length;
  const totais = {
    arquivos: resultados.length,
    documentos: contarClasse('documento'),
    eventos: contarClasse('evento'),
    envelopes: contarClasse('envelope'),
    desconhecidos: contarClasse('desconhecido'),
    pendencias: contarClasse('pendencia'),
  };
  return criarManifestoIdentificacao({
    id: `ident_${slug(`${manifesto.id}|${iniciadoEm}`)}`,
    manifestoRecebimentoId: manifesto.id,
    tenantId: manifesto.tenantId,
    empresaId: manifesto.empresaId,
    iniciadoEm,
    concluidoEm: agora().toISOString(),
    estado: totais.desconhecidos || totais.pendencias ? 'com_pendencias' : 'completo',
    totais,
    resultados,
  });
}

module.exports = { identificarManifesto };
