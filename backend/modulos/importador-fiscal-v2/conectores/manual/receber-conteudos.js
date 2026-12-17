'use strict';

const crypto = require('crypto');
const { criarArquivoRecebido } = require('../../contratos/arquivo-recebido');
const { criarManifestoRecebimento } = require('../../contratos/manifesto-recebimento');

function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function idCurto(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 20); }

/** Recepção V2 para conteúdos que já chegaram autenticados pela rota HTTP. */
async function receberConteudosManuais({ tenantId, empresaId, entradas, agora = () => new Date() } = {}) {
  if (!Array.isArray(entradas) || !entradas.length) throw new Error('IMPORTADOR_V2_CONTEUDOS_AUSENTES');
  const inicio = agora().toISOString();
  const manifestoId = `man_${idCurto(`${tenantId}|${empresaId}|${inicio}|${entradas.length}`)}`;
  const primeiroPorHash = new Map();
  const arquivos = entradas.map((entrada, indice) => {
    const conteudo = String(entrada?.conteudo || '');
    const bytes = Buffer.from(conteudo, 'utf8');
    const sha256 = hash(bytes);
    const repeticaoDeId = primeiroPorHash.get(sha256) || null;
    const id = `arq_${String(indice + 1).padStart(8, '0')}_${sha256.slice(0, 12)}`;
    if (!repeticaoDeId) primeiroPorHash.set(sha256, id);
    return criarArquivoRecebido({
      id, tenantId: String(tenantId), empresaId: String(empresaId), manifestoId,
      origem: 'manual', nome: String(entrada?.arquivo || `arquivo-${indice + 1}.xml`).split('/').pop(),
      caminhoRelativo: String(entrada?.arquivo || `arquivo-${indice + 1}.xml`).replace(/\\/g, '/'),
      mime: 'application/xml', tamanhoBytes: bytes.length, sha256,
      posicao: indice, fonte: { tipo: 'http_autenticado', indice }, recebidoEm: inicio,
      resultadoTecnico: { estado: repeticaoDeId ? 'repetido' : 'unico', codigo: repeticaoDeId ? 'CONTEUDO_REPETIDO' : 'RECEBIDO' },
      repeticaoDeId,
    }, async () => bytes);
  });
  return criarManifestoRecebimento({
    id: manifestoId, tenantId: String(tenantId), empresaId: String(empresaId), origem: 'manual',
    iniciadoEm: inicio, concluidoEm: agora().toISOString(), estado: 'completo',
    solicitacao: { canal: 'http', quantidade: entradas.length },
    totais: {
      fontesRaiz: entradas.length, arquivosFisicos: entradas.length, arquivosBrutos: arquivos.length,
      unicos: arquivos.filter((item) => item.resultadoTecnico.estado === 'unico').length,
      repetidos: arquivos.filter((item) => item.resultadoTecnico.estado === 'repetido').length,
      rejeitadosTecnicos: 0, bytesBrutos: arquivos.reduce((soma, item) => soma + item.tamanhoBytes, 0),
      pacotes: 0, entradasPacote: 0,
    },
    pacotes: [], ocorrencias: [], arquivos,
  });
}

module.exports = { receberConteudosManuais };
