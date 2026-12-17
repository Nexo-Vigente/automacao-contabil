/**
 * Cliente OpenAI - loop agentico via Responses API (function calling + web_search).
 * Paridade com cliente-ia.js (Anthropic): passos, compactacao, conclusao e validacao.
 */

const OpenAI = require('openai');
const segredos = require('../seguranca/segredos');
const modelosConsultor = require('./modelos-consultor');
const { compactarMsgsPesquisa, MAX_COMPACTACOES, textoDeBloco } = require('./consultor-compactacao');
const { sanitizarSaidaUI } = require('../consultor/sanitiza-andaime');

const MODELO_PADRAO = segredos.obter('OPENAI_MODEL', 'gpt-5.4-nano');
const MAX_TOKENS = Number(segredos.obter('OPENAI_MAX_TOKENS'))
  || Number(segredos.obter('CONSULTOR_MAX_TOKENS'))
  || 16384;
const MAX_PASSOS = Math.min(Number(segredos.obter('CONSULTOR_MAX_PASSOS', '12')) || 12, 12);
const ORCAMENTO_TOKENS = Number(segredos.obter('CONSULTOR_ORCAMENTO_TOKENS', '0')) || 0;
const WEB_CONTEXT = segredos.obter('CONSULTOR_WEB_CONTEXT', 'low');
const REASONING_EFFORT = segredos.obter('CONSULTOR_REASONING_EFFORT', 'medium');

const CONCLUIR = 'Pare de pesquisar. Escreva AGORA a resposta final ao usuário — completa, organizada e com as fontes — usando tudo que você já reuniu acima. Não peça mais ferramentas.';

const VALIDACAO_ATIVA = segredos.obter('CONSULTOR_VALIDACAO') === 'on';
const VALIDACAO_MIN = Number(segredos.obter('CONSULTOR_VALIDACAO_MIN', '3')) || 3;
const VALIDACAO_PASSOS = Number(segredos.obter('CONSULTOR_VALIDACAO_PASSOS', '4')) || 4;
const VALIDAR = 'REVISAO FINAL da sua resposta acima, por um ANGULO NOVO: o que voce ainda NAO verificou e que poderia mudar ou completar a conclusao? Se houver lacuna relevante, use as ferramentas pra checar SO o que faltou. Se ja estiver correto, confirme em 1-2 linhas comecando com "Revisado:".';

const _clientes = new Map();

function cliente(apiKey) {
  const chave = apiKey || segredos.chaveOpenai();
  if (!chave) throw new Error('Chave OpenAI ausente (.env ou SECRETS_FILE).');
  if (!_clientes.has(chave)) _clientes.set(chave, new OpenAI({ apiKey: chave }));
  return _clientes.get(chave);
}

function orcamentoParaModelo(modeloId) {
  if (ORCAMENTO_TOKENS > 0) return ORCAMENTO_TOKENS;
  const ctx = modelosConsultor.validar(modeloId).contexto || 200000;
  const pct = Number(segredos.obter('CONSULTOR_ORCAMENTO_PCT', '0.85')) || 0.85;
  return Math.floor(ctx * pct);
}

function separarTools(tools) {
  const fn = [];
  const hosted = [];
  for (const t of tools || []) {
    if (t.name && t.input_schema) {
      fn.push({
        type: 'function',
        name: t.name,
        description: t.description || '',
        parameters: t.input_schema,
        strict: false,
      });
    } else if (
      t.type === 'web_search'
      || String(t.type || '').startsWith('web_search')
    ) {
      hosted.push({
        type: 'web_search',
        search_context_size: t.search_context_size || WEB_CONTEXT,
      });
    }
  }
  return { fn, hosted };
}

function montarInputDeMsgs(msgs) {
  return (msgs || [])
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: textoDeBloco(m.content) || String(m.content || ''),
    }))
    .filter((m) => m.content);
}

function montarMensagens(system, mensagens) {
  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of mensagens || []) {
    msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') });
  }
  return msgs;
}

function paramsLimiteSaida(modeloId, max) {
  const id = String(modeloId || '').toLowerCase();
  const novo = id.startsWith('gpt-5') || id.startsWith('o1') || id.startsWith('o3') || id.startsWith('o4');
  return novo ? { max_completion_tokens: max } : { max_tokens: max };
}

function queryWeb(item) {
  const action = item?.action;
  if (action?.type === 'search' && action.query) return String(action.query);
  return '';
}

function formatarSaidaWeb(item) {
  const action = item?.action;
  if (!action) return 'sem resultados';
  if (action.type === 'search') {
    const sources = Array.isArray(action.sources) ? action.sources : [];
    if (sources.length) {
      return sources.slice(0, 6).map((s) => {
        const url = s.url || '';
        const title = s.title || url;
        return title && url && title !== url ? `${title}\n${url}` : (url || title);
      }).filter(Boolean).join('\n\n') || `busca: ${action.query || ''}`;
    }
    return action.query ? `busca: ${action.query}` : 'sem resultados';
  }
  if (action.url) return String(action.url);
  return 'sem resultados';
}

function serializarEstavel(valor) {
  if (Array.isArray(valor)) return `[${valor.map(serializarEstavel).join(',')}]`;
  if (valor && typeof valor === 'object') {
    return `{${Object.keys(valor).sort().map((k) => `${JSON.stringify(k)}:${serializarEstavel(valor[k])}`).join(',')}}`;
  }
  return JSON.stringify(valor);
}

function emitirWebConcluida(item, onFerramenta, webVistos, ferramentasChamadas) {
  const id = item?.id || item?.item_id;
  if (!id || webVistos.has(`done:${id}`)) return;
  webVistos.add(`done:${id}`);
  const query = queryWeb(item) || 'pesquisa na web';
  if (!webVistos.has(`start:${id}`)) {
    webVistos.add(`start:${id}`);
    onFerramenta?.({ fase: 'inicio', nome: 'buscar_web', input: { query } });
  }
  onFerramenta?.({
    fase: 'fim',
    nome: 'buscar_web',
    input: { query },
    saida: formatarSaidaWeb(item),
  });
  if (ferramentasChamadas && !ferramentasChamadas.includes('buscar_web')) {
    ferramentasChamadas.push('buscar_web');
  }
}

function extrairTextoResposta(resp) {
  return (resp?.output || [])
    .filter((x) => x.type === 'message' || x.type === 'output_text')
    .flatMap((x) => {
      if (x.type === 'output_text') return [x.text || ''];
      return (x.content || [])
        .filter((c) => c.type === 'output_text' || c.type === 'text')
        .map((c) => c.text || '');
    })
    .join('')
    .trim();
}

async function consumirStream(stream, onTexto, onFerramenta, webVistos, ferramentasChamadas) {
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let responseFinal = null;

  for await (const event of stream) {
    if (event.type === 'response.output_text.delta') {
      onTexto?.(event.delta || '');
    }
    if (event.type === 'response.web_search_call.searching') {
      const key = `start:${event.item_id}`;
      if (!webVistos.has(key)) {
        webVistos.add(key);
        onFerramenta?.({ fase: 'inicio', nome: 'buscar_web', input: { query: 'pesquisando...' } });
      }
    }
    if (event.type === 'response.output_item.done') {
      const item = event.item;
      if (item?.type === 'web_search_call' && item.status === 'completed') {
        emitirWebConcluida(item, onFerramenta, webVistos, ferramentasChamadas);
      }
    }
    if (event.type === 'response.completed') {
      responseFinal = event.response;
      if (event.response?.usage) {
        tokensEntrada += event.response.usage.input_tokens || 0;
        tokensSaida += event.response.usage.output_tokens || 0;
      }
      for (const item of event.response?.output || []) {
        if (item.type === 'web_search_call' && item.status === 'completed') {
          emitirWebConcluida(item, onFerramenta, webVistos, ferramentasChamadas);
        }
      }
    }
  }

  return { response: responseFinal, tokensEntrada, tokensSaida };
}

async function streamAgente({
  system, mensagens, tools = [], executar, onTexto, onFerramenta, onProgresso, toolChoice, maxTokens, apiKey, model, maestro,
}) {
  const m = maestro || {
    agente: () => {},
    viagemOpenAIInicio: () => {},
    devolverToolsParaIA: () => {},
    sseTexto: () => {},
    promptEnviado: () => {},
    toolChamada: () => {},
    toolRetorno: () => {},
    iaRespostaFinal: () => {},
    ativo: false,
  };
  const oai = cliente(apiKey);
  const modeloId = model || MODELO_PADRAO;
  const teto = Number(maxTokens) || MAX_TOKENS;
  const { fn, hosted } = separarTools(tools);
  const allTools = [...fn, ...hosted];
  const webVistos = new Set();
  const quiet = !!m.ativo; // maestro já narra — evita log duplicado

  const msgs = [...mensagens];
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let tokensBudget = 0;
  let compactacoes = 0;
  const ferramentasChamadas = [];
  const resultadosFerramentas = new Map();
  const orcamento = orcamentoParaModelo(modeloId);

  let previousResponseId = null;
  let input = montarInputDeMsgs(msgs);

  m.promptEnviado?.({
    system,
    mensagens: msgs,
    tools: allTools,
    toolChoice,
    modelo: modeloId,
    provedor: 'openai',
  });

  function resetChain(novoInput) {
    previousResponseId = null;
    input = novoInput ?? montarInputDeMsgs(msgs);
  }

  async function rodarLoop({ maxPassos, comTools = true, tc = null, rotulo = 'principal' }) {
    let stopReason = '';
    let respContent = '';

    for (let passo = 0; passo < maxPassos; passo += 1) {
      if (passo > 0 || rotulo !== 'principal') onProgresso?.({ passo: passo + 1, fase: rotulo });

      const modoPasso = tc && passo === 0
        ? `tool_choice=${tc.name}`
        : (comTools ? 'com tools' : 'sem tools');
      if (!quiet) {
        console.log(`[CONSULTOR][openai] ${rotulo} passo ${passo + 1}/${maxPassos}${tc && passo === 0 ? ` ·tool_choice=${tc.name}` : ''}${comTools ? '' : ' ·sem tools'}`);
      }
      m.viagemOpenAIInicio(passo + 1, `${rotulo !== 'principal' ? `${rotulo} ·` : ''}${modoPasso}`);

      const params = {
        model: modeloId,
        instructions: system || '',
        input,
        max_output_tokens: teto,
        stream: true,
        store: true, // obrigatorio para previous_response_id (viagem 2 apos function_call)
        // Uma ferramenta por viagem deixa o fluxo auditável e evita duas ações
        // concorrentes sobre a mesma empresa/artefato.
        parallel_tool_calls: false,
      };
      if (String(modeloId).startsWith('gpt-5')) {
        params.reasoning = { effort: REASONING_EFFORT };
      }
      if (comTools && allTools.length) params.tools = allTools;
      if (hosted.length && comTools) {
        params.include = ['web_search_call.action.sources'];
      }
      if (tc && passo === 0) params.tool_choice = { type: 'function', name: tc.name };
      if (previousResponseId) params.previous_response_id = previousResponseId;

      let stream;
      try {
        stream = await oai.responses.create(params);
      } catch (e) {
        const msg = String(e?.message || e);
        if (previousResponseId && /previous response.*not found/i.test(msg)) {
          console.log('[CONSULTOR][openai] previous_response_id expirado ·retentando com historico completo');
          resetChain(montarInputDeMsgs(msgs));
          delete params.previous_response_id;
          params.input = input;
          stream = await oai.responses.create(params);
        } else {
          throw e;
        }
      }
      const turno = await consumirStream(stream, onTexto, onFerramenta, webVistos, ferramentasChamadas);
      tokensEntrada += turno.tokensEntrada;
      tokensSaida += turno.tokensSaida;
      tokensBudget += turno.tokensEntrada + turno.tokensSaida;

      const resp = turno.response;
      if (!resp) {
        m.agente('fim turno', 'resposta vazia');
        break;
      }

      const outputText = extrairTextoResposta(resp);
      if (outputText) respContent = outputText;

      if (resp.status === 'incomplete' && resp.incomplete_details?.reason === 'max_output_tokens') {
        const fc = (resp.output || []).find((x) => x.type === 'function_call');
        console.log(`[CONSULTOR][openai] max_output_tokens (teto=${teto}) ·function_call parcial=${fc ? fc.name : 'nenhum'}`);
        stopReason = 'max_tokens';
        break;
      }

      const functionCalls = (resp.output || []).filter((x) => x.type === 'function_call');
      if (!functionCalls.length) {
        stopReason = 'end_turn';
        m.agente('fim turno', 'sem function_call ·resposta final');
        if (outputText) m.iaRespostaFinal?.(outputText);
        break;
      }

      stopReason = 'tool_use';

      const blocosAssistant = [];
      if (outputText) blocosAssistant.push({ type: 'text', text: outputText });
      for (const call of functionCalls) {
        let inputObj = {};
        try { inputObj = JSON.parse(call.arguments || '{}'); } catch { /* vazio */ }
        blocosAssistant.push({ type: 'tool_use', name: call.name, input: inputObj });
      }
      if (blocosAssistant.length) msgs.push({ role: 'assistant', content: blocosAssistant });

      const parsed = functionCalls.map((call) => {
        let inputObj = {};
        try { inputObj = JSON.parse(call.arguments || '{}'); } catch { /* vazio */ }
        const chave = `${call.name}:${serializarEstavel(inputObj)}`;
        if (resultadosFerramentas.has(chave)) {
          if (!quiet) console.log(`[CONSULTOR][openai] function_call repetida bloqueada · ${call.name}`);
          return { call, inputObj, chave, repetida: true };
        }
        ferramentasChamadas.push(call.name);
        if (!quiet) {
          console.log(`[CONSULTOR][openai] function_call · ${call.name}(${Object.keys(inputObj).join(', ')})`);
        }
        m.toolChamada?.(call.name, inputObj);
        onFerramenta?.({ fase: 'inicio', nome: call.name, input: inputObj });
        return { call, inputObj, chave, repetida: false };
      });

      const resolucoes = await Promise.all(parsed.map(async ({ call, inputObj, chave, repetida }) => {
        if (repetida) {
          return {
            call,
            saidaStr: `${resultadosFerramentas.get(chave)}\n\n[Consulta idêntica já executada neste turno; use o resultado acima e finalize.]`,
          };
        }
        let saida;
        try {
          saida = await executar(call.name, inputObj);
        } catch (e) {
          saida = `Erro ao executar a ferramenta: ${e.message}`;
        }
        const saidaStr = String(saida || '');
        const erro = /^(Erro|Nao consegui|BLOQUEADO)/i.test(saidaStr.trim());
        if (!quiet) {
          if (erro) console.log(`[CONSULTOR][openai] ferramenta ERRO ${call.name}: ${saidaStr.slice(0, 240)}`);
          else console.log(`[CONSULTOR][openai] ferramenta OK ${call.name} · ${saidaStr.length} chars`);
        }
        m.toolRetorno?.(call.name, saidaStr, { ok: !erro });
        onFerramenta?.({ fase: 'fim', nome: call.name, input: inputObj, saida: sanitizarSaidaUI(saida) });
        resultadosFerramentas.set(chave, saidaStr);
        return { call, saidaStr };
      }));

      const outputs = [];
      const resultados = [];
      let payloadChars = 0;
      for (const { call, saidaStr } of resolucoes) {
        payloadChars += saidaStr.length;
        outputs.push({ type: 'function_call_output', call_id: call.call_id, output: saidaStr });
        resultados.push({ type: 'tool_result', content: saidaStr });
      }
      msgs.push({ role: 'user', content: resultados });

      m.devolverToolsParaIA(functionCalls.map((c) => c.name), payloadChars);

      previousResponseId = resp.id;
      input = outputs;

      if (tokensBudget > orcamento && compactacoes < MAX_COMPACTACOES && rotulo === 'principal') {
        try {
          const extra = await compactarMsgsPesquisa({ msgs, apiKey, modeloId, onProgresso });
          tokensEntrada += extra.tokensEntrada;
          tokensSaida += extra.tokensSaida;
          tokensBudget = extra.tokensEntrada + extra.tokensSaida;
          compactacoes += 1;
          onProgresso?.({ fase: 'continuando', passo: passo + 1 });
          console.log(`[CONSULTOR][openai] orcamento ${tokensBudget}/${orcamento} ? compactacao ${compactacoes}/${MAX_COMPACTACOES}`);
          resetChain();
        } catch (e) {
          console.log(`[CONSULTOR][openai] compactacao falhou: ${e.message} ? concluir`);
          stopReason = 'orcamento';
          break;
        }
      } else if (tokensBudget > orcamento && rotulo === 'principal') {
        stopReason = 'orcamento';
        break;
      }
    }

    return { stopReason, content: respContent };
  }

  async function concluir() {
    onProgresso?.({ fase: 'conclusao' });
    msgs.push({ role: 'user', content: CONCLUIR });
    resetChain();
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

  if (VALIDACAO_ATIVA && ferramentasChamadas.length >= VALIDACAO_MIN && respContent) {
    onProgresso?.({ fase: 'validando' });
    onTexto('\n\n');
    msgs.push({ role: 'assistant', content: respContent });
    msgs.push({ role: 'user', content: VALIDAR });
    resetChain();
    const v = await rodarLoop({ maxPassos: VALIDACAO_PASSOS, rotulo: 'validacao' });
    if (v.stopReason === 'tool_use' || v.stopReason === 'orcamento') await concluir();
  }

  if (!quiet) {
    console.log(`[CONSULTOR][openai] fim ·stop_reason=${stopReason}${cortou ? ` ·cortou=${cortou}` : ''} ·compactacoes=${compactacoes} ·ferramentas=${ferramentasChamadas.length} [${ferramentasChamadas.join(', ')}] ·tokens=${tokensEntrada}+${tokensSaida}`);
  }
  m.agente('openai fim', `ferramentas=[${ferramentasChamadas.join(', ')}] tokens=${tokensEntrada}+${tokensSaida}`);
  return { tokensEntrada, tokensSaida, ferramentasChamadas, stopReason, cortou, compactacoes };
}

async function completarTexto({ system, mensagens, maxTokens = 2000, apiKey, model }) {
  const msgs = montarMensagens(system, mensagens);
  const modeloId = model || MODELO_PADRAO;
  const resp = await cliente(apiKey).chat.completions.create({
    model: modeloId,
    ...paramsLimiteSaida(modeloId, maxTokens),
    messages: msgs,
  });
  const texto = resp.choices?.[0]?.message?.content || '';
  return {
    texto,
    tokensEntrada: resp.usage?.prompt_tokens || 0,
    tokensSaida: resp.usage?.completion_tokens || 0,
  };
}

module.exports = { streamAgente, completarTexto, serializarEstavel, MODELO_PADRAO, MAX_TOKENS, MAX_PASSOS };
