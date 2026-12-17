'use strict';

const crypto = require('crypto');

function texto(valor) { return String(valor ?? '').trim(); }

function assinaturaEvento(evento) {
  return [
    evento.tipoDocumento, evento.tipo, evento.codigo,
    evento.alvo?.chave, evento.alvo?.identidadeAlternativa,
    evento.sequencia, evento.protocolo, evento.data,
    evento.homologacao,
  ].map(texto).join('|');
}

function qualidade(evento) {
  return [evento.homologacao, evento.protocolo, evento.data, evento.alvo?.chave]
    .filter((valor) => texto(valor)).length;
}

function hashCurto(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 24); }

function consolidarEventos(eventos) {
  const grupos = new Map();
  for (const evento of eventos) {
    const assinatura = assinaturaEvento(evento);
    if (!grupos.has(assinatura)) grupos.set(assinatura, []);
    grupos.get(assinatura).push(evento);
  }
  return [...grupos.entries()].map(([assinatura, representacoes]) => {
    const ordenadas = [...representacoes].sort((a, b) => qualidade(b) - qualidade(a) || a.id.localeCompare(b.id));
    const referencia = ordenadas[0];
    return Object.freeze({
      id: `evc_${hashCurto(assinatura)}`,
      assinatura,
      evento: referencia,
      eventoIds: Object.freeze(ordenadas.map((item) => item.id).sort()),
      quantidadeRepresentacoes: ordenadas.length,
      evidencias: Object.freeze(ordenadas.map((item) => Object.freeze({
        eventoId: item.id, arquivoId: item.arquivoId, sha256: item.sha256,
        caminhoConteudo: item.caminhoConteudo,
        escopoEvento: item.evidencia?.escopoEvento || null,
        janela: item.evidencia?.janela || null,
      }))),
    });
  }).sort((a, b) => a.assinatura.localeCompare(b.assinatura));
}

module.exports = { consolidarEventos, assinaturaEvento };
