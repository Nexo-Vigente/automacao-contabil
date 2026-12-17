/** Contexto mínimo para rotear continuações sem contaminar uma pergunta nova. */

function texto(m) {
  return String(m?.content ?? m?.texto ?? '').trim();
}

function ehContinuacao(pergunta) {
  const q = String(pergunta || '').trim().toLowerCase();
  if (!q) return false;
  return q.length <= 120 && (
    /^(e\b|agora\b|ent[aã]o\b|tamb[eé]m\b|compare\b|continue\b|detalhe\b|explique\b)/i.test(q)
    || /\b(ela|ele|dela|dele|essa|esse|isso|anterior|mesma|mesmo|nesse|nessa)\b/i.test(q)
    || /^qual\b/i.test(q)
  );
}

function perguntaParaRoteamento(mensagens) {
  const usuarios = (mensagens || []).filter((m) => m?.role === 'user').map(texto).filter(Boolean);
  const atual = usuarios[usuarios.length - 1] || '';
  if (!ehContinuacao(atual) || usuarios.length < 2) return atual;
  const anteriores = usuarios.slice(-4, -1);
  return `${atual}\nContexto recente da mesma conversa: ${anteriores.join(' | ')}`;
}

module.exports = { ehContinuacao, perguntaParaRoteamento };
