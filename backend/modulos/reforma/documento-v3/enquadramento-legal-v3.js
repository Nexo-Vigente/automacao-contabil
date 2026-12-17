'use strict';

function normalizarCnae(valor) {
  const codigo = String(valor == null ? '' : valor).replace(/\D/g, '').slice(0, 7);
  return codigo.length === 7 ? codigo : null;
}

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function codigosServico(resultado) {
  const linhas = [];
  const vistos = new Set();
  for (const hit of [resultado, ...(resultado?.hits || [])]) {
    const codigo = String(hit?.item_lc116 || '').trim();
    if (!codigo || vistos.has(codigo)) continue;
    vistos.add(codigo);
    const nomeBruto = String(hit?.item_lc116_nome || '').trim();
    const nome = nomeBruto.replace(new RegExp(`^${codigo.replace('.', '\\.')}\\s*[—-]?\\s*`, 'i'), '').trim();
    linhas.push(Object.freeze({ codigo, nome: nome || null }));
  }
  return Object.freeze(linhas);
}

function classificarCnae(atividade, referenciaTotal, resolverCnae) {
  const codigo = normalizarCnae(atividade?.codigo);
  const resultado = resolverCnae(codigo);
  const status = resultado?.status;
  if (!['entra', 'duvida', 'pendente', 'sem_redutor'].includes(status)) {
    throw new Error(`DOCUMENTO_V3_ENQUADRAMENTO_STATUS_INVALIDO: ${codigo} (${status || 'ausente'})`);
  }
  const fatorAuditado = numero(resultado?.fator);
  const fator = fatorAuditado;
  const referencia = numero(referenciaTotal);
  const estimada = referencia != null && fator != null
    ? Math.round(referencia * fator * 100) / 100 : null;
  const artigos = [...new Set((resultado?.artigos || []).filter(Boolean).map(String))];
  if (!artigos.length) {
    throw new Error(`DOCUMENTO_V3_ENQUADRAMENTO_ARTIGO_AUSENTE: ${codigo}`);
  }

  return Object.freeze({
    atividade: Object.freeze({
      ...atividade,
      codigo,
      descricao: String(atividade?.descricao || resultado?.concla || '').trim() || null,
    }),
    status,
    fator,
    aliquotaReferencia: referencia,
    aliquotaEstimada: estimada,
    artigos: Object.freeze(artigos),
    artigoEnquadramento: resultado?.artigoEnquadramento || null,
    artigoEfeito: resultado?.artigoEfeito || null,
    efeito: resultado?.efeito || null,
    inciso: resultado?.inciso || null,
    perfilNome: status === 'sem_redutor'
      ? 'Sem redutor setorial'
      : String(resultado?.concla || atividade?.descricao || 'Atividade com redutor').trim(),
    badge: Object.freeze(status === 'entra'
      ? { tipo: 'classificado_redutor', label: 'Classificado com redutor' }
      : status === 'duvida' || status === 'pendente'
        ? { tipo: 'duvida', label: status === 'pendente' ? 'Pendente' : 'Dúvida' }
        : { tipo: 'classificado_sem_redutor', label: 'Classificado sem redutor setorial' }),
    codigosServico: codigosServico(resultado),
    resultadoAuditado: resultado,
  });
}

function montarEnquadramentoLegal({
  atividades = [], referenciaTotal = null, resolverCnae,
} = {}) {
  const resolver = typeof resolverCnae === 'function' ? resolverCnae
    : (cnae) => require('../motor-v3').iniciar().classificarAtividade({ cnae });
  const vistos = new Set();
  const cards = [];
  for (const atividade of atividades || []) {
    const codigo = normalizarCnae(atividade?.codigo);
    if (!codigo || vistos.has(codigo)) continue;
    vistos.add(codigo);
    cards.push(classificarCnae({ ...atividade, codigo }, referenciaTotal, resolver));
  }
  return Object.freeze({ cards: Object.freeze(cards), fonte: 'Motor V3 · resultado cadastral canônico' });
}

module.exports = { montarEnquadramentoLegal, classificarCnae, codigosServico, normalizarCnae };
