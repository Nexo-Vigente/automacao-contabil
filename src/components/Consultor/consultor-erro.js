/**
 * Classifica erros do Consultor para o card vermelho padronizado.
 * @returns {{ codigo:string, titulo:string, mensagem:string, acao:'retry'|'login'|null, dica?:string }}
 */
export function classificarErroConsultor(mensagem, contexto = {}) {
  const msg = String(mensagem || '').trim() || 'Nao consegui completar sua solicitacao.';
  const txt = msg.toLowerCase();
  const status = contexto.status;

  if (
    contexto.codigo === 'conexao'
    || /conex(?:a[\u00E3]?o|ao)|interrompid|network|fetch failed|failed to fetch|internet/i.test(txt)
  ) {
    return {
      codigo: 'conexao',
      titulo: 'Erro de conexao',
      mensagem: msg,
      acao: 'retry',
      dica: 'Verifique sua internet e tente enviar de novo.',
    };
  }

  if (
    status === 401
    || contexto.codigo === 'sessao'
    || /sess(?:a[\u00E3]?o|ao) expir|fa(?:c[\u00E7]a|ca) login|entre novamente|n(?:a[\u00E3]?o|ao) autentic|token expir|unauthorized|login para continuar/i.test(txt)
  ) {
    return {
      codigo: 'sessao',
      titulo: 'Sessao expirada',
      mensagem: msg.includes('login') || msg.includes('expir')
        ? msg
        : 'Sua sessao expirou. Faca login para continuar usando o Consultor.',
      acao: 'login',
    };
  }

  if (status === 402 || /limite mensal|limite de ia|limite de uso/i.test(txt)) {
    return {
      codigo: 'limite',
      titulo: 'Limite de uso atingido',
      mensagem: msg,
      acao: null,
      dica: 'O limite mensal de IA foi atingido. Ajuste o plano ou aguarde o proximo ciclo.',
    };
  }

  if (
    contexto.ferramenta === 'gerar_estudo'
    || contexto.ferramenta === 'gerar_documento'
    || contexto.codigo === 'documento'
    || /n(?:a[\u00E3]?o|ao) (?:foi poss(?:i[\u00ED]?vel|ivel)|consegui) gerar|pdf|planilha|documento|puppeteer|chrome/i.test(txt)
  ) {
    return {
      codigo: 'documento',
      titulo: contexto.titulo || 'Nao foi possivel gerar o documento',
      mensagem: msg,
      acao: 'retry',
      dica: contexto.dica || 'Voce pode tentar de novo. Se persistir, troque para um modelo mais capaz.',
    };
  }

  return {
    codigo: 'generico',
    titulo: 'Algo deu errado',
    mensagem: msg,
    acao: 'retry',
    dica: contexto.dica,
  };
}

/** Monta passo `{ tipo:'erro', ... }` para o transcript. */
export function criarPassoErro(mensagem, contexto = {}) {
  return { tipo: 'erro', ...classificarErroConsultor(mensagem, contexto) };
}

/** Detecta erros antigos salvos como markdown italico (_Erro..._). */
export function pareceErroMarkdown(markdown) {
  const t = String(markdown || '').trim();
  if (!/^_(.+)_$/.test(t)) return false;
  const inner = t.slice(1, -1).toLowerCase();
  return /erro|expir|conex|limite|login|interromp|n(?:a[\u00E3]?o|ao) consegui|sess(?:a[\u00E3]?o|ao)/i.test(inner);
}

export function extrairErroMarkdown(markdown) {
  const t = String(markdown || '').trim();
  const m = t.match(/^_(.+)_$/);
  return m ? m[1].trim() : t;
}
