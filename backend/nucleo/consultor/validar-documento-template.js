/**
 * Valida se um template gerar_documento corresponde ao que o contador pediu.
 * Evita alucinacao (ex.: honorarios_xlsx quando pediu PDF do estudo).
 */

const PEDIDO_ESTUDO_CONVERSA = /\b(estudo|conversa|disso|deste|desse|da\s+analise|da\s+conversa|que\s+(voc[e?]\s+)?(fez|montou|analiso|preparou)|pdf\s+(desse|deste|do\s+estudo)|planilha\s+(desse|deste|do\s+estudo)|excel\s+(desse|deste))\b/i;

/** Tema honorários ? SEM "carteira de clientes" (consulta de status ? PDF). */
const TEMA_HONORARIOS = /\b(honor[aá]rio|honorarios|simula[cç][a?]o\s+(de\s+)?honor|quanto\s+cobrar|cobran[cç]a\s+por\s+cliente|precifica[cç][a?]o\s+(de\s+)?honor|planilha\s+(de\s+)?honor|mrr)\b/i;

const REGRAS = {
  carteira_honorarios: TEMA_HONORARIOS,
  carteira_honorarios_xlsx: TEMA_HONORARIOS,
  reforma_empresa: /\b(reforma\s+tribut[aá]ria|documento\s+(da\s+)?reforma|carta\s+reforma|pdf\s+da\s+reforma|an[aá]lise\s+(da\s+)?reforma|simula[cç][a?]o\s+(da\s+)?reforma)\b/i,
  faturamento_relatorio: /\b(faturamento|relat[oó]rio\s+(de\s+)?faturamento|notas?\s+fiscais?\s+(da\s+)?empresa|pdf\s+(de\s+)?faturamento)\b/i,
};

const ROTULOS = {
  carteira_honorarios: 'simulacao de honorarios (PDF)',
  carteira_honorarios_xlsx: 'planilha de honorarios da carteira',
  reforma_empresa: 'PDF da Reforma por empresa',
  faturamento_relatorio: 'relatorio de faturamento',
};

const PEDE_ARQUIVO = /\b(pdf|planilha|excel|xlsx|exporta[r]?|gera[r]?|monta[r]?|emitir|baixar|documento|imprim[ae])\b/i;

/**
 * @param {string} tipo - tipo do catalogo (gerar_documento)
 * @param {string} ultimaPergunta - ultima mensagem do contador neste turno
 * @returns {{ ok: boolean, mensagem?: string }}
 */
function validarTipoDocumento(tipo, ultimaPergunta) {
  const txt = String(ultimaPergunta || '').trim();
  if (!txt) {
    return { ok: false, mensagem: 'Nao foi possivel validar o pedido. Pergunte ao contador o que exportar antes de gerar documento.' };
  }

  if (PEDIDO_ESTUDO_CONVERSA.test(txt)) {
    return {
      ok: false,
      mensagem: 'O contador pediu exportar ESTE ESTUDO/CONVERSA. Use gerar_estudo com formato pdf ou xlsx (planilha). NUNCA use templates (honorarios, reforma, faturamento) neste caso.',
    };
  }

  // Honorários: exige pedido explícito de arquivo (n?o dispara em "como está a carteira")
  if (
    (tipo === 'carteira_honorarios' || tipo === 'carteira_honorarios_xlsx')
    && !PEDE_ARQUIVO.test(txt)
  ) {
    return {
      ok: false,
      mensagem: 'Simulacao de honorarios so com pedido explicito de PDF/planilha (ex.: "gere o PDF da simulacao de honorarios"). Para status da carteira use auditoria/financeiro ? nao gerar_documento.',
    };
  }

  // Planilha/excel generico sem mencionar honorarios ? provavelmente quer o estudo, nao template
  if (
    (tipo === 'carteira_honorarios' || tipo === 'carteira_honorarios_xlsx')
    && /\b(planilha|excel|xlsx|csv|exporta[r]?)\b/i.test(txt)
    && !TEMA_HONORARIOS.test(txt)
  ) {
    return {
      ok: false,
      mensagem: 'O contador pediu planilha/exportacao do estudo ou material da conversa. Use gerar_estudo com formato=xlsx. Planilha de honorarios so quando pedir explicitamente "honorarios" ou "simulacao de honorarios da carteira".',
    };
  }

  const re = REGRAS[tipo];
  if (re && !re.test(txt)) {
    return {
      ok: false,
      mensagem: `Bloqueado: o contador NAO pediu "${ROTULOS[tipo] || tipo}" nesta mensagem. So chame gerar_documento com este tipo se ele mencionar isso explicitamente. Para material da conversa, use gerar_estudo.`,
    };
  }

  return { ok: true };
}

module.exports = { validarTipoDocumento, PEDIDO_ESTUDO_CONVERSA, REGRAS };
