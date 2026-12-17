/**
 * Cliente de IA — camada que fala com o provedor de modelo.
 *
 * Loop agêntico com:
 *  - até CONSULTOR_MAX_PASSOS (default 12) rodadas de ferramentas
 *  - compactação automática de contexto quando o orçamento estoura
 *  - conclusão garantida (resposta escrita) se ainda pedir ferramentas no fim
 */

const modelosConsultor = require('./modelos-consultor');
const openaiCliente = require('./cliente-openai');
const { completarTexto, MODELO_PADRAO, cliente } = require('./cliente-ia-interno');
const { compactarMsgsPesquisa, MAX_COMPACTACOES } = require('./consultor-compactacao');
const { sanitizarSaidaUI } = require('../consultor/sanitiza-andaime');

const MAX_TOKENS = Number(process.env.CONSULTOR_MAX_TOKENS) || 16384;
const MAX_PASSOS = Math.min(Number(process.env.CONSULTOR_MAX_PASSOS) || 12, 12);
const ORCAMENTO_TOKENS = Number(process.env.CONSULTOR_ORCAMENTO_TOKENS) || 0; // 0 = usa % do contexto do modelo

const CONCLUIR = 'Pare de pesquisar. Escreva AGORA a resposta final ao usuário — completa, organizada e com as fontes — usando tudo que você já reuniu acima. Não peça mais ferramentas.';

const VALIDACAO_ATIVA = process.env.CONSULTOR_VALIDACAO === 'on';
const VALIDACAO_MIN = Number(process.env.CONSULTOR_VALIDACAO_MIN) || 3;
const VALIDACAO_PASSOS = Number(process.env.CONSULTOR_VALIDACAO_PASSOS) || 4;
const VALIDAR = 'REVISÃO FINAL da sua resposta acima, por um ÂNGULO NOVO: o que você ainda NÃO verificou e que poderia mudar ou completar a conclusão? Se houver lacuna relevante, use as ferramentas pra checar SÓ o que faltou. Se já estiver correto, confirme em 1-2 linhas começando com "Revisado:".';

function orcamentoParaModelo(modeloId) {
  if (ORCAMENTO_TOKENS > 0) return ORCAMENTO_TOKENS;
  const ctx = modelosConsultor.validar(modeloId).contexto || 200000;
  const pct = Number(process.env.CONSULTOR_ORCAMENTO_PCT) || 0.85;
  return Math.floor(ctx * pct);
}

/**
 * Loop agêntico com streaming.
 */
async function streamAgente({
  system, mensagens, tools = [], executar, onTexto, onFerramenta, onProgresso, toolChoice, maxTokens, apiKey, model, maestro,
}) {
  const modeloId = model || MODELO_PADRAO;
  if (modelosConsultor.provedorDe(modeloId) === 'openai') {
    return openaiCliente.streamAgente({
      system, mensagens, tools, executar, onTexto, onFerramenta, onProgresso, toolChoice, maxTokens, apiKey, model: modeloId, maestro,
    });
  }

  const msgs = [...mensagens];
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let tokensBudget = 0;
  let compactacoes = 0;
  const ferramentasChamadas = [];
  const teto = Number(maxTokens) || MAX_TOKENS;
  const orcamento = orcamentoParaModelo(modeloId);
  const m = maestro || {
    viagemOpenAIInicio: () => {},
    devolverToolsParaIA: () => {},
    sseTexto: () => {},
    promptEnviado: () => {},
    toolChamada: () => {},
    toolRetorno: () => {},
    iaRespostaFinal: () => {},
    ativo: false,
  };
  const quiet = !!m.ativo;

  m.promptEnviado?.({
    system,
    mensagens: msgs,
    tools,
    toolChoice,
    modelo: modeloId,
    provedor: 'anthropic',
  });

  async function rodarLoop({ maxPassos, comTools = true, tc = null, rotulo = 'principal' }) {
    let stopReason = '';
    let content = null;

    for (let passo = 0; passo < maxPassos; passo += 1) {
      if (passo > 0 || rotulo !== 'principal') onProgresso?.({ passo: passo + 1, fase: rotulo });

      const params = { model: modeloId, max_tokens: teto, system, messages: msgs };
      if (comTools && tools.length) params.tools = tools;
      if (tc && passo === 0) params.tool_choice = tc;
      if (!quiet) {
        console.log(`[CONSULTOR][anthropic] ${rotulo} passo ${passo + 1}/${maxPassos}${tc && passo === 0 ? ` · tool_choice=${tc.name}` : ''}`);
      }
      m.viagemOpenAIInicio(passo + 1, `${rotulo !== 'principal' ? `${rotulo} ·` : ''}${comTools ? 'com tools' : 'sem tools'}`);

      const stream = cliente(apiKey).messages.stream(params);

      const webVistos = new Set();
      const emitirWeb = (bloco) => {
        if (bloco.type === 'server_tool_use' && bloco.name === 'web_search') {
          if (webVistos.has(bloco.id)) return;
          webVistos.add(bloco.id);
          onFerramenta?.({ fase: 'inicio', nome: 'buscar_web', input: bloco.input || {} });
        } else if (bloco.type === 'web_search_tool_result') {
          const chave = `r:${bloco.tool_use_id || bloco.id || ''}`;
          if (webVistos.has(chave)) return;
          webVistos.add(chave);
          const itens = Array.isArray(bloco.content) ? bloco.content.filter((x) => x.type === 'web_search_result') : [];
          const saida = itens.length
            ? itens.slice(0, 6).map((x) => `${x.title}\n${x.url}`).join('\n\n')
            : 'sem resultados';
          onFerramenta?.({ fase: 'fim', nome: 'buscar_web', input: {}, saida: sanitizarSaidaUI(saida) });
        }
      };

      stream.on('text', (delta) => onTexto(delta));
      stream.on('contentBlock', emitirWeb);
      const final = await stream.finalMessage();

      const inTok = final.usage?.input_tokens || 0;
      const outTok = final.usage?.output_tokens || 0;
      tokensEntrada += inTok;
      tokensSaida += outTok;
      tokensBudget += inTok + outTok;

      for (const bloco of final.content) emitirWeb(bloco);

      stopReason = final.stop_reason;
      content = final.content;

      if (final.stop_reason === 'max_tokens') {
        const tu = (final.content || []).find((b) => b.type === 'tool_use');
        if (!quiet) {
          console.log(`[CONSULTOR][anthropic] ⚠ max_tokens (teto=${teto}) · tool_use parcial=${tu ? tu.name : 'nenhum'}`);
        }
      }
      if (final.stop_reason === 'pause_turn') {
        msgs.push({ role: 'assistant', content: final.content });
        continue;
      }
      if (final.stop_reason !== 'tool_use') {
        const textoFinal = (final.content || [])
          .filter((b) => b.type === 'text')
          .map((b) => b.text || '')
          .join('');
        if (textoFinal) m.iaRespostaFinal?.(textoFinal);
        break;
      }

      msgs.push({ role: 'assistant', content: final.content });
      const toolBlocks = final.content.filter((b) => b.type === 'tool_use');
      for (const bloco of toolBlocks) {
        ferramentasChamadas.push(bloco.name);
        if (!quiet) {
          console.log(`[CONSULTOR][anthropic] tool_use · ${bloco.name}(${Object.keys(bloco.input || {}).join(', ')})`);
        }
        m.toolChamada?.(bloco.name, bloco.input || {});
        onFerramenta?.({ fase: 'inicio', nome: bloco.name, input: bloco.input || {} });
      }

      const resolucoes = await Promise.all(toolBlocks.map(async (bloco) => {
        let saida;
        try {
          saida = await executar(bloco.name, bloco.input || {});
        } catch (e) {
          saida = `Erro ao executar a ferramenta: ${e.message}`;
        }
        const saidaStr = String(saida || '');
        const erro = /^(Erro|Nao consegui|BLOQUEADO)/i.test(saidaStr.trim());
        m.toolRetorno?.(bloco.name, saidaStr, { ok: !erro });
        onFerramenta?.({ fase: 'fim', nome: bloco.name, input: bloco.input || {}, saida: sanitizarSaidaUI(saida) });
        return { type: 'tool_result', tool_use_id: bloco.id, content: saidaStr };
      }));
      msgs.push({ role: 'user', content: resolucoes });
      m.devolverToolsParaIA(toolBlocks.map((b) => b.name), resolucoes.reduce((n, r) => n + String(r.content || '').length, 0));

      if (tokensBudget > orcamento && compactacoes < MAX_COMPACTACOES && rotulo === 'principal') {
        try {
          const extra = await compactarMsgsPesquisa({ msgs, apiKey, modeloId, onProgresso });
          tokensEntrada += extra.tokensEntrada;
          tokensSaida += extra.tokensSaida;
          tokensBudget = extra.tokensEntrada + extra.tokensSaida;
          compactacoes += 1;
          onProgresso?.({ fase: 'continuando', passo: passo + 1 });
          if (!quiet) {
            console.log(`[CONSULTOR][anthropic] orçamento ${tokensBudget}/${orcamento} → compactação ${compactacoes}/${MAX_COMPACTACOES}`);
          }
        } catch (e) {
          if (!quiet) {
            console.log(`[CONSULTOR][anthropic] compactação falhou: ${e.message} → concluir`);
          }
          stopReason = 'orcamento';
          break;
        }
      } else if (tokensBudget > orcamento && rotulo === 'principal') {
        stopReason = 'orcamento';
        break;
      }
    }
    return { stopReason, content };
  }

  async function concluir() {
    onProgresso?.({ fase: 'conclusao' });
    const ultimo = msgs[msgs.length - 1];
    if (ultimo && ultimo.role === 'user' && Array.isArray(ultimo.content)) {
      ultimo.content.push({ type: 'text', text: CONCLUIR });
    } else {
      msgs.push({ role: 'user', content: CONCLUIR });
    }
    return rodarLoop({ maxPassos: 1, comTools: false, rotulo: 'conclusao' });
  }

  let { stopReason, content: respContent } = await rodarLoop({ maxPassos: MAX_PASSOS, tc: toolChoice });
  let cortou = null;

  if (stopReason === 'tool_use' || stopReason === 'orcamento') {
    cortou = stopReason;
    ({ stopReason, content: respContent } = await concluir());
  } else if (stopReason === 'max_tokens') {
    cortou = 'max_tokens';
  }

  if (VALIDACAO_ATIVA && ferramentasChamadas.length >= VALIDACAO_MIN && Array.isArray(respContent) && respContent.length) {
    onProgresso?.({ fase: 'validando' });
    onTexto('\n\n');
    msgs.push({ role: 'assistant', content: respContent });
    msgs.push({ role: 'user', content: VALIDAR });
    const v = await rodarLoop({ maxPassos: VALIDACAO_PASSOS, rotulo: 'validacao' });
    if (v.stopReason === 'tool_use' || v.stopReason === 'orcamento') await concluir();
  }

  if (!quiet) {
    console.log(`[CONSULTOR][anthropic] fim · stop_reason=${stopReason}${cortou ? ` · cortou=${cortou}` : ''} · compactacoes=${compactacoes} · ferramentas=${ferramentasChamadas.length} [${ferramentasChamadas.join(', ')}]`);
  }
  return { tokensEntrada, tokensSaida, ferramentasChamadas, stopReason, cortou, compactacoes };
}

module.exports = {
  streamAgente,
  completarTexto,
  MODELO_PADRAO,
  MAX_TOKENS,
  MAX_PASSOS,
};
