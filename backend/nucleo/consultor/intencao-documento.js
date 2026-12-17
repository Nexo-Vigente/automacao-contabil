/**
 * Classifica o que o contador quer exportar - fonte unica de verdade.
 *
 * Ferramentas:
 *   gerar_cps        - CPS / contrato fixo da empresa (template do escritorio)
 *   gerar_estudo     - material DESTA conversa (PDF ou XLSX)
 *   gerar_documento  - templates fixos (Reforma, faturamento, honorarios carteira)
 *
 * @returns {{ acao:'cps' }|{ acao:'estudo', formato:'pdf'|'xlsx', exportar?:boolean }|{ acao:'template', tipo:string }|null}
 */

function ultimaMsgUser(msgs) {
  return String([...msgs].reverse().find((m) => m.role === 'user')?.content || '').trim();
}

function txtAssist(msgs) {
  return String([...msgs].reverse().find((m) => m.role === 'assistant')?.content || '').toLowerCase();
}

/** Planilha/excel explicito na mensagem. */
function querPlanilha(txt) {
  return /\b(planilha|planilhas|excel|xlsx|csv|spreadsheet)\b/i.test(txt);
}

/** PDF explicito na mensagem. */
function querPdf(txt) {
  return /\bpdf\b/i.test(txt);
}

/** Atualidades normativas (CGSN, portarias, "saiu algo") — exige web_search proativo. */
function pedePesquisaAtualizacao(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;

  if (/\b(reforma\s+tribut[aá]ria|ibs|cbs)\b/i.test(t)
    && /\b(impacto|efeito|mudan|como\s+fica|quais|principais?)\b/i.test(t)) return true;

  if (/\b(cgsn|cgsim|comit[eê]\s+gestor)\b/i.test(t)) return true;
  if (/\b(saiu\s+alg|tem\s+alguma\s+coisa|alguma\s+novidade|o\s+que\s+(saiu|mudou|tem\s+de\s+novo)|not[ií]cias?\s+sobre)\b/i.test(t)) return true;
  if (/\b(portaria|resolu[cç][aã]o|instru[cç][aã]o\s+normativa|ato\s+conjunto|comunicado)\b/i.test(t)
    && /\b(recente|nova|novo|saiu|publicou|[uú]ltim|202[4-9]|cg\s*sn)\b/i.test(t)) return true;
  if (/\b(receita\s+federal|rfb)\b/i.test(t) && /\b(comunicado|instru[cç][aã]o\s+normativa|in\s+\d|portaria|publicou|saiu)\b/i.test(t)) return true;
  if (/\b(simples\s+nacional|lc\s*123|fator\s*r|pgdas|defis)\b/i.test(t)
    && /\b(mudou|novo|nova|saiu|portaria|resolu[cç][aã]o|comunicado|atualiza[cç][aã]o)\b/i.test(t)) return true;

  return false;
}

/** Honorários / MRR / valor da carteira — exige financeiro_carteira antes de pedir dados manuais. */
function pedeFinanceiroCarteira(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  if (/\b(mrr|receita\s+recorrente)\b/i.test(t)) return true;
  if (/\b(financeiro|aba\s+financeiro)\b/i.test(t) && /\b(carteira|honor|receita|mrr|quanto)\b/i.test(t)) return true;
  if (/\b(quanto\s+(recebo|ganho|faturamos|fatura)|valor\s+da\s+carteira|receita\s+(mensal|da\s+carteira|do\s+escrit[oó]rio))\b/i.test(t)) return true;
  if (/\b(honor[aá]rio|honorarios)\b/i.test(t) && /\b(carteira|m[eê]s|mensal|total|quanto|soma|recebo|clientes?|por\s+m[eê]s|cps)\b/i.test(t)) return true;
  if (/\b(calcular|simular|quanto\s+vale)\b.*\b(carteira|honor|receita)\b/i.test(t)) return true;
  if (/\b(soma|total)\b.*\b(cps|mrr)\b/i.test(t)) return true;
  return false;
}

/** Listar documentos já gerados — NÃO é exportar novo PDF. */
function pedeListarDocumentos(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  const pedeGerar = /\b(ger[ae]r?|cri[ae]r?|export[ae]r?|mont[ae]r?|emit[ae]r?|baix[ae]r?)\b/i.test(t);
  const negaGerar = /\bn[aã]o\s+(ger[ae]r?|cri[ae]r?|export[ae]r?|mont[ae]r?|emit[ae]r?|baix[ae]r?)\b/i.test(t)
    || /\b(sem|apenas)\s+list/i.test(t);
  if (pedeGerar && !negaGerar) return false;
  if (/\b(pdf|estudo)\b/i.test(t) && /\b(resum[oa]|desta\s+conversa|do\s+chat)\b/i.test(t)) return false;
  return /\b(liste|listar|mostre|quais)\b.*\b(documentos?|pdfs?|arquivos?\s+gerados?)\b/i.test(t)
    || /\b(documentos?|pdfs?)\b.*\b(gerados?|desta\s+conversa|da\s+conversa|salvos?)\b/i.test(t)
    || /\blistar_documentos\b/i.test(t);
}

/** Calcular DAS / alíquota efetiva Simples — usar calcular_simples. */
function pedeCalcularSimples(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  return /\b(calcule|calcular|quanto\s+(fica|é|e)\s+o\s+das|das\s+do\s+simples)\b/i.test(t)
    || (/\bdas\b/i.test(t) && /\b(rbt12|receita|anexo)\b/i.test(t))
    || /\bcalcular_simples\b/i.test(t);
}

/** Tabela de alíquotas Simples — usar tabela_simples, não web. */
function pedeTabelaSimples(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  if (pedePesquisaAtualizacao(txt)) return false;
  return (
    (/\b(tabela|al[ií]quotas?|faixas?)\b/i.test(t) && /\b(simples|anexo\s+[i-v1-5]|lc\s*123)\b/i.test(t))
    || /\btabela_simples\b/i.test(t)
    || /\banexo\s+(i{1,3}|iv|v|1|2|3|4|5)\b/i.test(t) && /\b(simples|al[ií]quota)\b/i.test(t)
  );
}

/** Importar notas de faturamento (TXT SP / XML) - NAO e relatorio PDF. */
function pedeImportarFaturamento(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  if (/\b(relat[o\u00f3]rio\s+(de\s+)?faturamento|pdf\s+(de\s+)?faturamento)\b/i.test(t)) return false;
  return /\b(import(ar|a)?|lan[c\u00e7]ar|subir|enviar|carregar)\b.*\b(faturamento|notas?\s+fiscais?|nfs-?e|xml|txt)\b/i.test(t)
    || /\b(faturamento|notas?\s+fiscais?|nfs-?e)\b.*\b(import(ar|a)?|lan[c\u00e7]ar|subir|enviar|carregar|txt|xml)\b/i.test(t)
    || /\bimportar\s+(o\s+)?faturamento\b/i.test(t);
}

/** CPS / contrato de prestacao de servicos (template fixo da empresa - NAO e estudo). */
function pedeGerarCps(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  if (/\bcps\b/i.test(t) && /\b(carteira|clientes|todos|mrr|honor)/i.test(t)) return false;
  if (/\b(honor[aá]rio|honorarios)\b/i.test(t) && /\b(carteira|clientes|todos)\b/i.test(t)) return false;
  if (/\bcps\b/i.test(t)) return true;
  if (/\bcontrato\s+de\s+prestac[a\u00e3]o\b/i.test(t)) return true;
  if (/\bprestac[a\u00e3]o\s+de\s+servic/i.test(t) && /\b(contrato|cps|ger[ae]|emit[ae]|honor)/i.test(t)) {
    return true;
  }
  if (/\bger[ae]r?\s+(o\s+)?cps\b/i.test(t)) return true;
  return false;
}

/** PDF/planilha da carteira de honorarios — SÓ com pedido explícito de arquivo + tema honorários.
 *  NÃO dispara em "como está minha carteira de clientes?" (consulta ≠ export).
 */
function pedeCarteiraHonorarios(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (!t) return false;
  // Exige verbo/artefato de exportação (pdf, planilha, gerar, exportar…)
  if (!pedeExportarArquivo(t)) return false;
  // Tema: honorários / simulação / MRR — nunca "carteira de clientes" sozinho
  if (/\b(honor[aá]rios?\s+(da\s+)?carteira|carteira\s+(de\s+)?honor|simula[cç][aã]o\s+(de\s+)?honor|precifica[cç][aã]o\s+(de\s+)?honor)\b/i.test(t)) {
    return true;
  }
  if (/\b(pdf|planilha|excel|xlsx)\s+(da\s+)?carteira\b/i.test(t)
    && /\b(honor|cps|mrr|financeiro)\b/i.test(t)) {
    return true;
  }
  if (/\b(honor[aá]rio|honorarios)\b/i.test(t)
    && /\b(carteira|clientes|mrr|cps|simula)\b/i.test(t)) {
    return true;
  }
  if (/\bcps\b/i.test(t) && /\b(carteira|clientes|todos)\b/i.test(t)) return true;
  if (pedeFinanceiroCarteira(txt)) return true;
  return false;
}

function contextoMencionaCarteiraHonorarios(msgs) {
  const at = txtAssist(msgs);
  // Sem "carteira" solto — senão "gere o pdf" após auditoria vira template de honorários
  return /\b(honor[aá]rio|honorarios|mrr|financeiro_carteira|ticket\s+m[eé]dio|simula[cç][aã]o\s+(de\s+)?honor)\b/i.test(at);
}

/** Exportar o que foi feito neste chat (estudo, simulacao, analise). */
function pedeMaterialDestaConversa(txt) {
  if (pedeGerarCps(txt)) return false;
  return /\b(estudo|conversa|chat|disso|deste|desse|dessa|da\s+analise|desta\s+analise|da\s+simulacao|dessa\s+simulacao|desta\s+simulacao|da\s+conversa|do\s+chat|que\s+(voc[e\u00ea]\s+)?(fez|montou|analiso|preparou|elaborou))\b/i.test(txt)
    || /\b(desse|deste|disso|dessa|desta|do\s+estudo|da\s+simulacao|dessa\s+simulacao|desta\s+simulacao)\b/i.test(txt);
}

function pedeExportacao(txt) {
  return /\b(ger[ae]r?|cri[ae]r?|mont[ae]r?|export[ae]r?|emit[ae]r?|fa[c\u00e7]a|fazer|faz|quero|preciso|baix[ae]r?|manda|envia)\b/i.test(txt);
}

/** "gere pdf desse estudo" - forca gerar_estudo no 1o turno. */
function pedeExportarEstudoPronto(txt, msgs = null) {
  if (pedeGerarCps(txt)) return false;
  if (pedeCarteiraHonorarios(txt)) return false;
  if (pedeListarDocumentos(txt)) return false;
  if (msgs && /\b(pdf|planilha|excel|xlsx)\b/i.test(txt) && contextoMencionaCarteiraHonorarios(msgs)) return false;
  if (/\b(ger[ae]|export[ae]|emit[ae]|baix[ae]|manda|envia)\s+(o\s+)?(pdf|planilha|excel|xlsx)\b/i.test(txt)) return true;
  if (/\b(pdf|planilha|excel|xlsx)\s+(desse|deste|desta|do\s+estudo|da\s+simulacao|dessa\s+simulacao)\b/i.test(txt)) return true;
  if (/\b(pdf|planilha|excel|xlsx)\b/i.test(txt) && pedeMaterialDestaConversa(txt)) return true;
  return false;
}

/** "fac a um estudo sobre X" - pesquisa primeiro, PDF no fim. */
function pedeElaborarEstudo(txt) {
  if (pedeGerarCps(txt)) return false;
  return /\b(fa[c\u00e7]a|fazer|faz|monte|elabore|preciso|quero)\s+(um\s+)?estudo\b/i.test(txt)
    || (/\bestudo\b/i.test(txt) && /\b(como\s+(?:fica|[e\u00e9])|situa[c\u00e7][a\u00e3]o|analise|an[a\u00e1]lise|verifica)\b/i.test(txt));
}

/**
 * Decide PDF ou XLSX para estudo da conversa.
 */
function formatoEstudo(txt) {
  if (querPlanilha(txt) && !querPdf(txt)) return 'xlsx';
  return 'pdf';
}

/** Pergunta analítica (sem pedido de arquivo) — não é export de template. */
function ehPerguntaAnalitica(txt) {
  const t = String(txt || '').trim().toLowerCase();
  if (/\b(pdf|planilha|excel|xlsx|exporta|gerar|monta|emitir|baixar|documento)\b/i.test(t)) return false;
  return /\b(quais?|como|o\s+que|impactos?|efeitos?|mudan[cç]as?|explica|me\s+fale|conte|principais?|diferen[cç]a)\b/i.test(t);
}

/** Contador pediu explicitamente gerar/baixar um arquivo. */
function pedeExportarArquivo(txt) {
  return /\b(pdf|planilha|excel|xlsx|exporta[r]?|gera[r]?|monta[r]?|emitir|baixar|documento|imprim[ae])\b/i.test(String(txt || ''));
}

function classificarIntencaoDocumento(msgs) {
  const txt = ultimaMsgUser(msgs).toLowerCase();
  if (!txt) return null;

  // CPS tem prioridade maxima - template fixo, NUNCA gerar_estudo
  if (pedeGerarCps(txt)) {
    return { acao: 'cps' };
  }

  if (pedeElaborarEstudo(txt)) {
    return { acao: 'estudo', formato: formatoEstudo(txt), exportar: false };
  }

  if (pedeCarteiraHonorarios(txt)) {
    return {
      acao: 'template',
      tipo: querPlanilha(txt) ? 'carteira_honorarios_xlsx' : 'carteira_honorarios',
    };
  }

  if (!pedeMaterialDestaConversa(txt)) {
    if (
      pedeExportarArquivo(txt)
      && !ehPerguntaAnalitica(txt)
      && /\b(reforma\s+tribut[a\u00e1]ria|pdf\s+(da\s+)?reforma|carta\s+reforma|documento\s+(da\s+)?reforma|simula[c\u00e7][a\u00e3]o\s+(da\s+)?reforma)\b/i.test(txt)
    ) {
      return { acao: 'template', tipo: 'reforma_empresa' };
    }
    if (
      pedeExportarArquivo(txt)
      && !ehPerguntaAnalitica(txt)
      && /\b(relat[o\u00f3]rio\s+(de\s+)?faturamento|pdf\s+(de\s+)?faturamento|faturamento\s+(da\s+empresa|em\s+pdf))\b/i.test(txt)
    ) {
      return { acao: 'template', tipo: 'faturamento_relatorio' };
    }
    if (
      pedeExportarArquivo(txt)
      && !ehPerguntaAnalitica(txt)
      && /\b(honor[a\u00e1]rio|honorarios|simula[c\u00e7][a\u00e3]o\s+(de\s+)?honor|precifica[c\u00e7][a\u00e3]o\s+(de\s+)?honor)\b/i.test(txt)
    ) {
      return {
        acao: 'template',
        tipo: querPlanilha(txt) ? 'carteira_honorarios_xlsx' : 'carteira_honorarios',
      };
    }
  }

  if (pedeListarDocumentos(txt)) {
    return null;
  }

  if (pedeExportarEstudoPronto(txt, msgs)) {
    return { acao: 'estudo', formato: formatoEstudo(txt), exportar: true };
  }

  if (/\b(pdf|planilha|excel|xlsx)\b/i.test(txt) && contextoMencionaCarteiraHonorarios(msgs)) {
    return {
      acao: 'template',
      tipo: querPlanilha(txt) ? 'carteira_honorarios_xlsx' : 'carteira_honorarios',
    };
  }

  const exporta = pedeExportacao(txt) || /\b(pdf|planilha|excel|xlsx|exporta)\b/i.test(txt);
  if (exporta && (pedeMaterialDestaConversa(txt) || /\bestudo\b/i.test(txt)) && !pedeListarDocumentos(txt)) {
    return { acao: 'estudo', formato: formatoEstudo(txt), exportar: true };
  }

  if (txt.length <= 50 && /^(ger[ae]|fa[c\u00e7]a|faz|mand[ae]|envi[ae]|isso|sim|ok|pode|bora)/.test(txt)) {
    const at = txtAssist(msgs);
    if (/\b(pdf|planilha|excel|xlsx)\b/.test(txt) && contextoMencionaCarteiraHonorarios(msgs)) {
      return {
        acao: 'template',
        tipo: querPlanilha(txt) ? 'carteira_honorarios_xlsx' : 'carteira_honorarios',
      };
    }
    if (pedeGerarCps(at)) return { acao: 'cps' };
    if (/\b(planilha|excel|xlsx)\b/.test(at) && pedeMaterialDestaConversa(at)) {
      return { acao: 'estudo', formato: 'xlsx', exportar: true };
    }
    if (/\bpdf\b/.test(at) || /gerar o pdf|gerando o pdf/.test(at)) {
      if (pedeGerarCps(ultimaMsgUser(msgs))) return { acao: 'cps' };
      if (contextoMencionaCarteiraHonorarios(msgs)) {
        return {
          acao: 'template',
          tipo: querPlanilha(at) ? 'carteira_honorarios_xlsx' : 'carteira_honorarios',
        };
      }
      return { acao: 'estudo', formato: 'pdf', exportar: true };
    }
    if (pedeMaterialDestaConversa(at) || /\bestudo\b/.test(at)) {
      return { acao: 'estudo', formato: formatoEstudo(at) || 'pdf', exportar: true };
    }
  }

  return null;
}

function pedeGerarEstudo(msgs) {
  const i = classificarIntencaoDocumento(msgs);
  return i?.acao === 'estudo' && i?.exportar === true;
}

function prometeuDocumentoNoTexto(texto) {
  const t = String(texto || '');
  // So promessas de acao futura — nao "o PDF acima" nem "posso gerar" (oferta).
  return /(?:deixe-me gerar|vou gerar|vou montar|gerar o pdf|gerar a planilha|preparar um estudo|montar o pdf|emitir o pdf|cham(?:arei|ando)\s+gerar_)/i.test(t);
}

/** Titulo de gerar_estudo que parece CPS erroneo. */
function tituloPareceCps(titulo) {
  const t = String(titulo || '').toLowerCase();
  return /\bcps\b/.test(t)
    || /\bcontrato\s+de\s+prestac/i.test(t)
    || (/\bprestac[a\u00e3]o\s+de\s+servic/i.test(t) && /\bcontrato\b/.test(t));
}

module.exports = {
  classificarIntencaoDocumento,
  pedeGerarEstudo,
  pedeGerarCps,
  pedeImportarFaturamento,
  pedePesquisaAtualizacao,
  pedeFinanceiroCarteira,
  pedeListarDocumentos,
  pedeTabelaSimples,
  pedeCalcularSimples,
  pedeCarteiraHonorarios,
  pedeElaborarEstudo,
  prometeuDocumentoNoTexto,
  tituloPareceCps,
  formatoEstudo,
  querPlanilha,
  querPdf,
};
