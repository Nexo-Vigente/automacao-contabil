/**
 * Detecta saudação / small talk no Consultor — gate antes de disparar ferramentas.
 *
 * O quê: classifica mensagens como "social" (ola, bom dia, tudo bem) vs pergunta substantiva.
 * Por quê: evitar que REGRA PROATIVIDADE + prefixo de competência empurrem auditoria_mes em "ola".
 * Como usar: avaliarGateSocial(pergunta, mensagens) no consultor.service antes do streamAgente.
 */

/** Normaliza texto para comparação (minúsculas, sem acento, sem pontuação). */
function normalizarSocial(texto) {
  return String(texto || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Remove bloco [Sistema: …] injetado por prefixoDataSistema / montarHistorico (O26-F). */
function removerPrefixoSistema(texto) {
  let t = String(texto || '').trim();
  if (!t.startsWith('[Sistema:')) return t;
  const partes = t.split('\n\n');
  if (partes.length > 1 && partes[0].startsWith('[Sistema:')) {
    return partes.slice(1).join('\n\n').trim();
  }
  return t.replace(/^\[Sistema:[^\]]*\]\s*/i, '').trim();
}

/** Termos fiscais/contábeis — se presentes, NÃO é só saudação. */
const TERMOS_SUBSTANTIVOS = /\b(auditoria|pendencia|pendencias|iss|das|mit|dctf|pgdas|defis|empresa|empresas|carteira|cnpj|faturamento|honorario|honorarios|socio|socios|simples|reforma|cnae|lei|agenda|obrigacao|obrigacoes|entregar|entrega|falta|faltam|cliente|clientes|cadastro|cadastrar|gerar|pdf|cps|mrr|junho|julho|agosto|competencia|serpro|esocial|mei|lucro|presumido|real|fator|anexo|nota|nfs|confirmar|confirmo)\b/;

/** Saudações puras (sem sim/ok — confirmação CPS é outro fluxo, O26-F). */
const PADROES_SOCIAL = [
  /^(ola|oi|eae|eai|hey|hi|hello|opa|fala)$/,
  /^(bom dia|boa tarde|boa noite)$/,
  /^(tudo bem|td bem|como vai|beleza|e ai)$/,
  /^(obrigado|obrigada|valeu|vlw|thanks|brigado)$/,
  /^(blz|show|legal)$/,
];

const ACK_CONFIRMACAO = /^(sim|nao|não|ok|confirmo|pode aplicar|pode|cancelo)$/;

/** Assistant pediu confirmação explícita no turno anterior. */
function historicoPedeConfirmacao(mensagens) {
  const ultimaAssist = [...(mensagens || [])].reverse().find((m) => m.role === 'assistant');
  if (!ultimaAssist) return false;
  const content = String(ultimaAssist.content ?? ultimaAssist.texto ?? '').toLowerCase();
  if (/\b(confirmar|confirma|posso aplicar|pr[eé]via|deseja confirmar|sim ou n[aã]o|clique em confirmar)\b/.test(content)) {
    return true;
  }
  const passos = ultimaAssist.passos || [];
  return passos.some((p) => p.tipo === 'confirmacao' && !p.resolvido);
}

/**
 * Mensagem é saudação / small talk sem pedido fiscal?
 * @param {string} texto — última mensagem do contador (pode conter prefixo [Sistema:…])
 * @param {{ mensagens?: Array }} [opts]
 * @returns {boolean}
 */
function ehMensagemSocial(texto, opts = {}) {
  const mensagens = opts.mensagens || [];
  const limpo = removerPrefixoSistema(texto);
  const raw = String(limpo || '').trim();
  if (!raw) return false;

  const norm = normalizarSocial(raw);
  if (!norm) return false;

  if (ACK_CONFIRMACAO.test(norm) || historicoPedeConfirmacao(mensagens)) return false;

  if (TERMOS_SUBSTANTIVOS.test(norm)) return false;

  if (/\b(quem|qual|quais|quanto|quantos|como|onde|quando|por que|porque)\b/.test(norm) && norm.length > 12) {
    return false;
  }

  if (/^[\p{Emoji}\p{Extended_Pictographic}\s]+$/u.test(raw) && raw.length <= 24) return true;

  for (const padrao of PADROES_SOCIAL) {
    if (padrao.test(norm)) return true;
  }

  if (norm.length <= 45) {
    const prefixos = ['ola', 'oi', 'bom dia', 'boa tarde', 'boa noite', 'eai', 'eae', 'opa'];
    for (const p of prefixos) {
      if (!norm.startsWith(p)) continue;
      const resto = norm.slice(p.length).trim();
      if (!resto) return true;
      if (/^(tudo bem|td bem|como vai|beleza|bom dia|boa tarde|boa noite)$/.test(resto)) return true;
    }
  }

  if (norm.length <= 18 && !/\d/.test(norm)) {
    const soCumprimento = /^(ola|oi|eai|eae|opa|fala|hey|hi)(\s+(ai|ae|la|la la))?$/;
    if (soCumprimento.test(norm)) return true;
  }

  return false;
}

/**
 * Gate completo para responder() — strip prefixo + só primeiro turno do usuário.
 * @param {string} pergunta
 * @param {Array<{role:string, content?:string, texto?:string}>} mensagens
 */
function avaliarGateSocial(pergunta, mensagens) {
  const users = (mensagens || []).filter((m) => m.role === 'user');
  if (users.length > 1) return false;
  return ehMensagemSocial(pergunta, { mensagens });
}

module.exports = {
  ehMensagemSocial,
  avaliarGateSocial,
  removerPrefixoSistema,
  normalizarSocial,
};
