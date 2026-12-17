'use strict';

const sessoes = new Map();
const TTL_MS = 30 * 60 * 1000;
const MAX_ITENS = 100000;
const MAX_BYTES = 512 * 1024 * 1024;

function chaveCorpus(corpus, escopo = {}) {
  const id = String(corpus?.id || '').trim();
  if (!id) throw new Error('IMPORTADOR_V2_CORPUS_AUSENTE');
  const tenantId = String(escopo.tenantId || '').trim();
  const userId = String(escopo.userId || '').trim();
  const empresaId = String(escopo.empresaId || '').trim();
  if (!tenantId || !userId || !empresaId) throw new Error('IMPORTADOR_V2_CORPUS_ESCOPO_AUSENTE');
  return `${tenantId}\u0000${userId}\u0000${empresaId}\u0000${id}`;
}

function limparExpiradas(agora = Date.now()) {
  for (const [chave, sessao] of sessoes) {
    if (agora - sessao.atualizadoEm > TTL_MS) sessoes.delete(chave);
  }
}

function tamanhoItem(item) {
  return Buffer.byteLength(String(item?.conteudo || ''), 'utf8');
}

function acumularCorpus(corpus, itens, escopo) {
  limparExpiradas();
  const chave = chaveCorpus(corpus, escopo);
  const id = String(corpus.id).trim();
  let sessao = sessoes.get(chave);
  if (!sessao) {
    sessao = { itens: [], bytes: 0, atualizadoEm: Date.now() };
    sessoes.set(chave, sessao);
  }
  const novos = Array.isArray(itens) ? itens : [];
  const bytesNovos = novos.reduce((total, item) => total + tamanhoItem(item), 0);
  if (sessao.itens.length + novos.length > MAX_ITENS || sessao.bytes + bytesNovos > MAX_BYTES) {
    sessoes.delete(chave);
    throw new Error('IMPORTADOR_V2_CORPUS_LIMITE_EXCEDIDO');
  }
  sessao.itens.push(...novos);
  sessao.bytes += bytesNovos;
  sessao.atualizadoEm = Date.now();
  return { id, recebidas: sessao.itens.length };
}

function fecharCorpus(corpus, escopo) {
  limparExpiradas();
  const chave = chaveCorpus(corpus, escopo);
  const sessao = sessoes.get(chave);
  if (!sessao || !sessao.itens.length) throw new Error('IMPORTADOR_V2_CORPUS_INCOMPLETO');
  sessoes.delete(chave);
  return sessao.itens;
}

function descartarCorpus(id, escopo) {
  sessoes.delete(chaveCorpus({ id }, escopo));
}

module.exports = { acumularCorpus, fecharCorpus, descartarCorpus, limparExpiradas };
