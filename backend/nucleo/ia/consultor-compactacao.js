/**
 * Compactao de contexto DURANTE o loop agntico (pesquisa longa).
 * Quando o oramento de tokens da pergunta estoura, resume o que j foi
 * consultado e reinicia o histrico para o modelo continuar de onde parou.
 */

const { completarTexto } = require('./cliente-ia-interno');

const MAX_COMPACTACOES = Number(process.env.CONSULTOR_MAX_COMPACTACOES) || 5;

function textoDeBloco(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => {
      if (b.type === 'text') return b.text || '';
      if (b.type === 'tool_use') {
        const args = JSON.stringify(b.input || {});
        return `[ferramenta ${b.name}(${args.slice(0, 200)}${args.length > 200 ? '' : ''})]`;
      }
      if (b.type === 'tool_result') {
        const t = String(b.content || '');
        return `[resultado]\n${t.slice(0, 1200)}${t.length > 1200 ? '' : ''}`;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

function extrairPerguntaOriginal(msgs) {
  for (const m of msgs) {
    if (m.role !== 'user') continue;
    const t = textoDeBloco(m.content);
    if (t && !t.startsWith('[CHECKPOINT') && !t.startsWith('[Resultado das ferramentas')) return t;
  }
  return '';
}

function historicoParaResumo(msgs) {
  const linhas = [];
  for (const m of msgs) {
    const t = textoDeBloco(m.content);
    if (!t) continue;
    const papel = m.role === 'user' ? 'Usurio' : 'Assistente';
    linhas.push(`${papel}:\n${t.slice(0, 8000)}`);
  }
  return linhas.join('\n\n---\n\n').slice(0, 120000);
}

/**
 * Substitui msgs por um checkpoint compactado.
 * @returns {{ tokensEntrada: number, tokensSaida: number }}
 */
async function compactarMsgsPesquisa({ msgs, apiKey, modeloId, onProgresso }) {
  onProgresso?.({ fase: 'compactando' });

  const pergunta = extrairPerguntaOriginal(msgs) || 'Continuar a pesquisa solicitada.';
  const bloco = historicoParaResumo(msgs);

  const { texto, tokensEntrada, tokensSaida } = await completarTexto({
    apiKey,
    model: modeloId,
    system: [
      'Voc resume pesquisas contbeis/jurdicas EM ANDAMENTO para continuidade de sesso.',
      'Preserve com preciso: pergunta original, leis/artigos j lidos e concluses parciais,',
      'ferramentas usadas, nmeros, CNPJs, o que AINDA falta verificar e prximos passos.',
      'Portugus do Brasil. Denso e factual. Mximo ~1500 palavras.',
    ].join(' '),
    mensagens: [{ role: 'user', content: bloco }],
    maxTokens: 2500,
  });

  const resumo = String(texto || '').trim();
  if (!resumo) throw new Error('Compactao vazia');

  msgs.length = 0;
  msgs.push(
    { role: 'user', content: pergunta },
    { role: 'assistant', content: 'Entendido. Continuo a pesquisa a partir do checkpoint.' },
    {
      role: 'user',
      content: [
        '[CHECKPOINT  pesquisa compactada para continuar]',
        resumo,
        '',
        'Continue a pesquisa de onde parou. Use ferramentas SOMENTE para o que AINDA falta verificar.',
        'Quando tiver material suficiente, escreva a resposta final completa ao contador.',
      ].join('\n'),
    },
  );

  console.log(`[CONSULTOR][compactacao] checkpoint  ${resumo.length} chars  +${tokensEntrada}+${tokensSaida} tok`);
  return { tokensEntrada, tokensSaida };
}

module.exports = {
  compactarMsgsPesquisa,
  MAX_COMPACTACOES,
  textoDeBloco,
};
