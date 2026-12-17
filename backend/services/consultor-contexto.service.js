/**
 * Gerenciamento de contexto do Consultor ? estilo Claude Code / Cursor.
 *
 * Monta o hist?rico enviado ? Anthropic com:
 *  - resumo persistido (rolling summary) quando a conversa cresce
 *  - ?ltimas N mensagens verbatim
 *  - ferramentas compactadas no texto do assistente (mem?ria t?cnica)
 *
 * Quando tokens_contexto passa do limiar (~75% de 200K), resume automaticamente.
 * N?O abre conversa nova ? compacta dentro da mesma sess?o.
 */

const { completarTexto } = require('../nucleo/ia/cliente-ia');
const modelosConsultor = require('../nucleo/ia/modelos-consultor');
const segredos = require('../nucleo/seguranca/segredos');
const { prefixoDataSistema } = require('../nucleo/consultor/data-referencia');
const conversasService = require('./consultor-conversas.service');

const CONTEXTO_MAX = Number(process.env.CONSULTOR_CONTEXTO_MAX) || 200000;
const LIMIAR_RESUMO = Number(process.env.CONSULTOR_CONTEXTO_RESUMIR_PCT) || 0.75;
const MENSAGENS_RECENTES = Number(process.env.CONSULTOR_MENSAGENS_RECENTES) || 16;
const MAX_SAIDA_FERRAMENTA = Number(process.env.CONSULTOR_TOOL_RESUMO_CHARS) || 600;

function truncar(s, n) {
  const t = String(s || '').trim();
  if (t.length <= n) return t;
  return `${t.slice(0, n)}?`;
}

/** Compacta passos do assistente para o hist?rico da API (inclui ferramentas). */
function formatarMensagemHistorico(row) {
  if (row.papel === 'user') {
    return { role: 'user', content: String(row.conteudo || '').trim() };
  }

  const passos = row.passos || [];
  const partes = [];

  for (const p of passos) {
    if (p.tipo === 'ferramenta' && p.saida) {
      const rotulo = p.rotulo || p.comando || 'ferramenta';
      partes.push(`[${rotulo}]\n${truncar(p.saida, MAX_SAIDA_FERRAMENTA)}`);
    }
  }

  const final = conversasService.textoFinalPassos(passos) || row.conteudo || '';
  if (final) partes.push(final);

  return { role: 'assistant', content: partes.join('\n\n').trim() || '?' };
}

function textoParaResumo(rows) {
  return rows.map((m) => {
    if (m.papel === 'user') return `Usu?rio: ${m.conteudo}`;
    const fmt = formatarMensagemHistorico(m);
    return `Assistente: ${fmt.content}`;
  }).join('\n\n');
}

async function resumirConversa({ db, tenant, userId, conversaId, apiKey, modelo }) {
  const conv = await conversasService.obterRaw(db, userId, conversaId);
  if (!conv) return null;

  const todas = await conversasService.listarMensagensRaw(db, userId, conversaId);
  if (todas.length < 4) return null;

  const manter = Math.min(MENSAGENS_RECENTES, todas.length);
  const antigas = todas.slice(0, Math.max(0, todas.length - manter));
  if (antigas.length === 0) return null;

  const bloco = textoParaResumo(antigas);
  const anterior = conv.resumo_contexto
    ? `Resumo anterior:\n${conv.resumo_contexto}\n\nNovos trechos:\n${bloco}`
    : bloco;

  const chave = apiKey || segredos.chaveParaModelo(tenant?.slug, modelo);
  const modeloId = modelosConsultor.resolver(modelo, tenant?.consultor_modelo).id;
  const { texto, tokensEntrada } = await completarTexto({
    apiKey: chave,
    model: modeloId,
    system: [
      'Voce resume conversas contabeis/tributarias para continuidade de sessao.',
      'Preserve: empresas/CNPJs citados, conclusoes, numeros, decisoes pendentes,',
      'obrigacoes mencionadas e preferencias do contador.',
      'Seja denso e factual. Portugues do Brasil. Maximo ~1200 palavras.',
    ].join(' '),
    mensagens: [{ role: 'user', content: anterior }],
    maxTokens: 1800,
  });

  const resumo = String(texto || '').trim();
  if (!resumo) return null;

  await conversasService.atualizarResumo(db, userId, conversaId, resumo, tokensEntrada);
  return resumo;
}

/**
 * Monta hist?rico para a API Anthropic a partir do banco.
 * Resume automaticamente se tokens_contexto >= limiar (antes da pr?xima pergunta).
 */
async function montarHistorico({ db, tenant, userId, conversaId, pergunta, apiKey, modelo }) {
  const conv = await conversasService.obterRaw(db, userId, conversaId);
  if (!conv) throw new Error('Conversa nao encontrada.');

  const ctxMax = modelosConsultor.resolver(modelo, tenant?.consultor_modelo).contexto;
  const limiar = Math.floor(ctxMax * LIMIAR_RESUMO);
  if ((conv.tokens_contexto || 0) >= limiar) {
    await resumirConversa({ db, tenant, userId, conversaId, apiKey, modelo }).catch(() => null);
  }

  const convAtual = await conversasService.obterRaw(db, userId, conversaId);
  const todas = await conversasService.listarMensagensRaw(db, userId, conversaId);

  const historico = [];

  if (convAtual?.resumo_contexto) {
    historico.push({
      role: 'user',
      content: `[Contexto resumido desta sess?o ? use como mem?ria da conversa]\n${convAtual.resumo_contexto}`,
    });
    historico.push({
      role: 'assistant',
      content: 'Entendido. Mantenho esse contexto e continuo a partir daqui.',
    });
  }

  const recentes = todas.slice(-MENSAGENS_RECENTES);
  for (const m of recentes) {
    const fmt = formatarMensagemHistorico(m);
    if (fmt.content) historico.push(fmt);
  }

  const perguntaLimpa = String(pergunta || '').trim();
  const prefixo = prefixoDataSistema();
  const perguntaComData = perguntaLimpa.startsWith('[Sistema:')
    ? perguntaLimpa
    : `${prefixo}\n\n${perguntaLimpa}`;
  historico.push({ role: 'user', content: perguntaComData });
  return historico;
}

/** Monta hist?rico a partir do payload legado do frontend (sem conversaId). */
function montarHistoricoLegado(mensagens) {
  return (mensagens || [])
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content ?? m.texto ?? '').trim(),
    }))
    .filter((m) => m.content);
}

module.exports = {
  montarHistorico,
  montarHistoricoLegado,
  resumirConversa,
  formatarMensagemHistorico,
  CONTEXTO_MAX,
  LIMIAR_RESUMO,
};
