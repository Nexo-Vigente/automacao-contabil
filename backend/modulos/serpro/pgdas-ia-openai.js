/**
 * Helpers OpenAI compartilhados — consultor PGDAS.
 */
const segredos = require('../../nucleo/seguranca/segredos');

/** Teto por tentativa. Modelo de raciocínio é lento, mas não é eterno. */
const TIMEOUT_MS = 180000;

function modeloComRaciocinio(model) {
  const m = String(model || '').toLowerCase();
  return m.startsWith('gpt-5') || /^o[0-9]/.test(m);
}

function normalizarConteudo(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part?.type === 'text' && part.text) return String(part.text);
        return '';
      })
      .join('');
  }
  return '';
}

function extrairJson(texto) {
  const raw = String(texto || '').trim();
  if (!raw) return { json: null, erro: 'resposta vazia' };
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : raw;
  try {
    return { json: JSON.parse(candidate), erro: null };
  } catch (e1) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return { json: JSON.parse(candidate.slice(start, end + 1)), erro: null };
      } catch (e2) {
        return { json: null, erro: e2.message || e1.message };
      }
    }
    return { json: null, erro: e1.message };
  }
}

function resolverMaxTokens(model) {
  const custom = parseInt(segredos.obter('OPENAI_PGDAS_CONSULTOR_MAX_TOKENS', ''), 10);
  if (custom > 0) return Math.min(128000, custom);
  if (modeloComRaciocinio(model)) {
    return parseInt(segredos.obter('OPENAI_PGDAS_GPT5_MIN_TOKENS', '8000'), 10) || 8000;
  }
  return 4096;
}

async function chamarOpenAIJson({ model, systemPrompt, userMessage, maxTokens, slug, responseFormat }) {
  const apiKey = segredos.chaveOpenai(slug) || '';
  if (!apiKey) throw new Error('OPENAI_API_KEY não configurada.');

  let tokens = maxTokens || resolverMaxTokens(model);
  let data;
  let ok;

  for (let t = 1; t <= 2; t++) {
    const body = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      max_completion_tokens: tokens,
    };
    if (responseFormat) {
      body.response_format = responseFormat;
    } else if (!modeloComRaciocinio(model)) {
      body.response_format = { type: 'json_object' };
    }

    // Sem timeout explícito o fetch fica pendurado no default do runtime e o
    // chamador não tem como desistir — foi assim que a classificação de extrato
    // ficou presa numa barra parada esperando a OpenAI.
    const ac = new AbortController();
    const alarme = setTimeout(() => ac.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`OpenAI não respondeu em ${Math.round(TIMEOUT_MS / 1000)}s.`);
      }
      throw err;
    } finally {
      clearTimeout(alarme);
    }

    ok = res.ok;
    data = await res.json().catch(() => ({}));
    const content = normalizarConteudo(data?.choices?.[0]?.message?.content);
    if (String(content).trim()) {
      const parsed = extrairJson(content);
      return {
        ok,
        json: parsed.json,
        parseErro: parsed.erro,
        content,
        usage: data.usage || null,
        model,
      };
    }
    if (t === 1 && modeloComRaciocinio(model)) tokens = Math.min(128000, tokens * 2);
  }

  if (!ok) {
    throw new Error(`OpenAI: ${data?.error?.message || 'Erro na API'}`);
  }
  throw new Error('OpenAI retornou resposta vazia.');
}

module.exports = {
  modeloComRaciocinio,
  normalizarConteudo,
  extrairJson,
  resolverMaxTokens,
  chamarOpenAIJson,
};
