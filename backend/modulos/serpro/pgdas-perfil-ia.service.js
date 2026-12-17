/**
 * Consultor PGDAS — análise IA com contexto completo (CNAEs, notas, declarações, manual).
 */
const fs = require('fs');
const path = require('path');
const { formatarDominioParaPrompt, validarIdAtividade } = require('../../utils/pgdasAtividadesDominio');
const pgdasPerfilService = require('./pgdas-perfil.service');
const { formatarNotasParaPromptIa, formatarEmpresaParaPromptIa } = require('../../utils/pgdasContextoNotas');
const logger = require('../../utils/logger');
const segredos = require('../../nucleo/seguranca/segredos');

const DEBUG_DIR = path.join(__dirname, '../logs');
const DEBUG_FILE = path.join(DEBUG_DIR, 'pgdas-consultor-last.json');

const SYSTEM_PROMPT = `Você é o Consultor PGDAS-D da plataforma Nexo Automação Contábil.

Sua missão: analisar UMA empresa optante pelo Simples Nacional e definir um MAPA PERMANENTE de como declarar no PGDAS-D (programa 2018 / Serpro Integra Contador).

REGRAS OBRIGATÓRIAS:
1. Use EXCLUSIVAMENTE os idAtividade da tabela oficial Serpro (números 1 a 43) fornecida no contexto.
2. Baseie-se no Manual PGDAS-D 2018 e no domínio Serpro — NÃO invente códigos.
3. Cada "linha" do mapa representa um TIPO DE RECEITA/NOTA que a empresa pode emitir (ex.: serviço de representação, venda de mercadoria, locação).
4. Para cada linha informe:
   - rotulo (nome curto em português)
   - tipo_nota: servico | mercadoria | locacao | industrializacao | exportacao | misto
   - codigos_servico: códigos LC 116 ou municipais vistos nas notas (array, pode ser vazio)
   - id_atividade_padrao: id Serpro (número)
   - id_atividade_fator_r: id alternativo quando Fator R >= 28% (ou null se não aplicável)
   - quando_usar: texto para o contador ("Quando emitir NFS-e de...")
   - instrucao: qual opção marcar no PGDAS (texto do manual)
   - confianca: alta | media | baixa
5. Se a empresa tem APENAS um tipo de receita, retorne UMA linha.
6. Se CNAEs indicam atividades distintas (comércio + serviço), retorne MÚLTIPLAS linhas.
7. Locação de bens móveis no PGDAS é grupo 5 (ids 7 ou 8), NÃO confundir com serviços Anexo III.
8. Representação comercial / intermediação com Anexo III sem Fator R e ISS no município → em geral id 14.
9. Se Fator R >= 28% em CNAE Anexo V → considerar ids 10, 11 ou 12 conforme ISS.
10. Declarações anteriores no Serpro NÃO trazem idAtividade — use como histórico de que a empresa declara, não como prova da atividade.

RESPONDA APENAS com JSON válido (sem markdown fora do JSON), neste formato:
{
  "resumo": "2-4 frases sobre o perfil PGDAS desta empresa",
  "estudo": "texto legível em português (3-8 parágrafos) explicando o raciocínio para o contador",
  "alertas": ["lista de pontos de atenção"],
  "linhas": [
    {
      "rotulo": "string",
      "tipo_nota": "servico",
      "codigos_servico": ["10.05"],
      "cnaes_vinculados": ["4618401"],
      "id_atividade_padrao": 14,
      "id_atividade_fator_r": 11,
      "quando_usar": "string",
      "instrucao": "string",
      "confianca": "alta",
      "regras": { "iss_retido": false, "iss_proprio_municipio": true, "fator_r_aplicavel": true }
    }
  ]
}`;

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

function truncar(txt, max = 4000) {
  const s = String(txt || '');
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n… [truncado ${s.length - max} chars]`;
}

function salvarDebugArquivo(payload) {
  const ativo =
    process.env.PGDAS_CONSULTOR_DEBUG === '1' ||
    process.env.PGDAS_CONSULTOR_DEBUG === 'true' ||
    process.env.DEBUG_PGDAS_CONSULTOR === '1';
  if (!ativo) return;
  try {
    if (!fs.existsSync(DEBUG_DIR)) fs.mkdirSync(DEBUG_DIR, { recursive: true });
    fs.writeFileSync(DEBUG_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err) {
    logger.warn('PGDAS_DEBUG_FILE', err.message);
  }
}

function logDebugTerminal(payload) {
  logger.block([
    '🔍 PGDAS_CONSULTOR_DEBUG',
    `Arquivo: ${DEBUG_FILE}`,
    `Modelo: ${payload.modelo}`,
    `Finish: ${payload.finishReason || '—'}`,
    `Usage: ${JSON.stringify(payload.usage || {})}`,
    `System chars: ${payload.tamanhos?.system || 0} | User chars: ${payload.tamanhos?.user || 0}`,
    `Resposta chars: ${payload.tamanhos?.resposta || 0}`,
    '--- USER (preview) ---',
    truncar(payload.userMessagePreview, 2500),
    '--- RESPOSTA IA (preview) ---',
    truncar(payload.respostaRaw, 2500) || '(vazia)',
    '--- PARSE ---',
    payload.parseOk ? 'OK' : `FALHOU: ${payload.parseErro || 'JSON inválido'}`,
  ]);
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

function validarRespostaIa(json) {
  if (!json || typeof json !== 'object') {
    throw new Error('A IA não retornou JSON válido. Tente novamente.');
  }
  if (!Array.isArray(json.linhas) || !json.linhas.length) {
    throw new Error('A IA não sugeriu linhas de atividade. Tente novamente.');
  }
  for (const l of json.linhas) {
    const id = Number(l.id_atividade_padrao);
    if (!validarIdAtividade(id)) {
      throw new Error(`IA retornou idAtividade inválido: ${l.id_atividade_padrao}`);
    }
    if (l.id_atividade_fator_r != null && !validarIdAtividade(Number(l.id_atividade_fator_r))) {
      throw new Error(`IA retornou idAtividade Fator R inválido: ${l.id_atividade_fator_r}`);
    }
  }
  return json;
}

function montarUserMessage(contexto) {
  const dominio = formatarDominioParaPrompt();
  const emp = contexto.empresa;

  const notasTxt = formatarNotasParaPromptIa(contexto.notasDetalhadas || [], emp);

  const declTxt =
    contexto.declaracoes?.periodos?.length > 0
      ? contexto.declaracoes.periodos
          .slice(0, 12)
          .map((d) => `- PA ${d.periodoApuracao} | op: ${d.operacao || '—'} | decl: ${d.numeroDeclaracao || '—'}`)
          .join('\n')
      : '(Sem histórico Serpro ou indisponível)';

  return `${formatarEmpresaParaPromptIa(emp, contexto.cnaes, contexto.anexosSimples)}

# NOTAS NO FATURAMENTO 3D (detalhe completo — até 30 mais recentes, xml/manual)
${notasTxt}

# DECLARAÇÕES PGDAS ANTERIORES (Serpro — amostra)
${declTxt}

# TABELA OFICIAL idAtividade (Serpro PGDASD — usar SOMENTE estes ids)
${dominio}

# TRECHO MANUAL PGDAS-D 2018 (atividades econômicas)
${contexto.manualPgdas}

---
Com base em TODOS os dados acima (notas com tomador, município, ISS, discriminação), monte o mapa permanente PGDAS desta empresa.
Retorne o JSON conforme instruções do system prompt.`;
}

function montarUserMessageRefino(contexto, estudoAnterior, observacao) {
  const base = montarUserMessage(contexto);
  const anteriorJson = JSON.stringify(estudoAnterior, null, 2);
  return `${base}

# ANÁLISE ANTERIOR DA IA (JSON — revisar e corrigir se necessário)
${anteriorJson}

# OBSERVAÇÃO DO CONTADOR (prioridade sobre inferências anteriores)
${observacao.trim()}

---
O contador enviou esclarecimentos ou correções sobre a análise anterior.
Releia o manual PGDAS-D, a tabela idAtividade e os CNAEs/notas considerando EXATAMENTE o que o contador disse.
Ajuste resumo, estudo, alertas e linhas do mapa se necessário.
Retorne o JSON COMPLETO atualizado conforme instruções do system prompt.`;
}

function resolverMaxTokens(model) {
  const custom = parseInt(segredos.obter('OPENAI_PGDAS_CONSULTOR_MAX_TOKENS', ''), 10);
  if (custom > 0) return Math.min(128000, custom);
  if (modeloComRaciocinio(model)) {
    const gpt5Min = parseInt(segredos.obter('OPENAI_PGDAS_GPT5_MIN_TOKENS', '24000'), 10) || 24000;
    return Math.min(128000, gpt5Min);
  }
  return 4096;
}

async function chamarOpenAI({ model, userMessage, maxTokens }) {
  const apiKey = segredos.chaveOpenai() || '';
  const body = {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userMessage },
    ],
    max_completion_tokens: maxTokens,
  };
  if (!modeloComRaciocinio(model)) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function executarConsultorIa(empresaId, userId, userMessage, logTitulo) {
  const apiKey = segredos.chaveOpenai() || '';
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY não configurada — necessária para o consultor PGDAS.');
  }

  const contexto = await pgdasPerfilService.montarContextoConsultor(empresaId, userId);
  if (!contexto) throw new Error('Empresa não encontrada.');

  if (contexto.empresa.regime !== 'simples_nacional' && contexto.empresa.regime !== 'mei') {
    throw new Error('Consultor PGDAS disponível apenas para Simples Nacional ou MEI.');
  }

  const model = segredos.obter('OPENAI_PGDAS_CONSULTOR_MODEL', 'gpt-4o-mini');
  let maxTokens = resolverMaxTokens(model);

  logger.block([
    logTitulo,
    `Empresa: ${contexto.empresa.razaoSocial} (${empresaId})`,
    `Modelo: ${model}`,
    `Max tokens: ${maxTokens}`,
    `CNAEs: ${contexto.cnaes.length} | Notas: ${contexto.notasResumo.length} | Decl: ${contexto.declaracoes.periodos?.length || 0}`,
    `Manual chars: ${(contexto.manualPgdas || '').length}`,
  ]);

  let data;
  let ok;
  let status;
  let tentativa = 1;

  for (tentativa = 1; tentativa <= 2; tentativa++) {
    const resp = await chamarOpenAI({ model, userMessage, maxTokens });
    ok = resp.ok;
    status = resp.status;
    data = resp.data;

    const choice = data?.choices?.[0];
    const content = normalizarConteudo(choice?.message?.content);
    if (String(content).trim()) break;

    if (tentativa === 1 && modeloComRaciocinio(model)) {
      maxTokens = Math.min(128000, maxTokens * 2);
      logger.warn('PGDAS_CONSULTOR_RETRY', `Resposta vazia — retry com ${maxTokens} tokens`);
      continue;
    }
    break;
  }

  const choice = data?.choices?.[0];
  const finishReason = choice?.finish_reason || null;
  const content = normalizarConteudo(choice?.message?.content);
  const { json: parsed, erro: parseErro } = extrairJson(content);

  const debugPayload = {
    timestamp: new Date().toISOString(),
    empresaId,
    empresa: contexto.empresa.razaoSocial,
    modelo: model,
    maxTokens,
    tentativas: tentativa,
    finishReason,
    usage: data?.usage || null,
    tamanhos: {
      system: SYSTEM_PROMPT.length,
      user: userMessage.length,
      resposta: content.length,
    },
    userMessagePreview: userMessage,
    respostaRaw: content,
    openaiOk: ok,
    openaiStatus: status,
    openaiError: data?.error || null,
    parseOk: !!parsed,
    parseErro,
    parsedPreview: parsed,
  };

  salvarDebugArquivo(debugPayload);
  logDebugTerminal(debugPayload);

  if (!ok) {
    const errMsg = data?.error?.message || status || 'Erro OpenAI';
    throw new Error(`OpenAI: ${errMsg}`);
  }

  if (!String(content).trim()) {
    const extra = modeloComRaciocinio(model)
      ? ' Modelos gpt-5* gastam tokens em raciocínio — use OPENAI_PGDAS_CONSULTOR_MODEL=gpt-4o-mini ou aumente OPENAI_PGDAS_GPT5_MIN_TOKENS.'
      : '';
    throw new Error(
      `Resposta vazia da IA (finish_reason=${finishReason || '?'}).${extra} Veja backend/logs/pgdas-consultor-last.json`
    );
  }

  let validado;
  try {
    validado = validarRespostaIa(parsed);
  } catch (err) {
    throw new Error(`${err.message} Veja backend/logs/pgdas-consultor-last.json`);
  }

  const estudoTexto = [
    validado.resumo || '',
    '',
    validado.estudo || '',
    '',
    ...(validado.alertas?.length ? ['**Alertas:**', ...validado.alertas.map((a) => `• ${a}`)] : []),
  ].join('\n');

  const perfil = await pgdasPerfilService.salvarEstudoIa(empresaId, userId, {
    resumo: validado.resumo,
    estudoTexto,
    estudoJson: validado,
  });

  return {
    perfil,
    estudo: validado,
    uso: data.usage || null,
    modelo: model,
    debugArquivo: DEBUG_FILE,
    contextoResumo: {
      cnaes: contexto.cnaes.length,
      notas: contexto.notasResumo.length,
      declaracoes: contexto.declaracoes.periodos?.length || 0,
      manualIncluido: !!contexto.manualPgdas && contexto.manualPgdas.length > 100,
    },
  };
}

async function gerarEstudoConsultor(empresaId, userId) {
  const contexto = await pgdasPerfilService.montarContextoConsultor(empresaId, userId);
  if (!contexto) throw new Error('Empresa não encontrada.');
  const userMessage = montarUserMessage(contexto);
  return executarConsultorIa(empresaId, userId, userMessage, '🧠 PGDAS_CONSULTOR_IA');
}

async function refinarEstudoConsultor(empresaId, userId, observacao) {
  const obs = String(observacao || '').trim();
  if (!obs) throw new Error('Informe o detalhe ou correção para refinar a análise.');
  if (obs.length > 4000) throw new Error('Observação muito longa (máx. 4000 caracteres).');

  const perfilAtual = await pgdasPerfilService.buscarPerfil(empresaId, userId);
  if (!perfilAtual) throw new Error('Empresa não encontrada.');

  const estudoAnterior = perfilAtual.estudoIaJson;
  if (!estudoAnterior?.linhas?.length) {
    throw new Error('Gere o estudo com IA antes de refinar.');
  }

  const contexto = await pgdasPerfilService.montarContextoConsultor(empresaId, userId);
  if (!contexto) throw new Error('Empresa não encontrada.');

  const userMessage = montarUserMessageRefino(contexto, estudoAnterior, obs);
  return executarConsultorIa(empresaId, userId, userMessage, '🔄 PGDAS_CONSULTOR_REFINO');
}

module.exports = {
  gerarEstudoConsultor,
  refinarEstudoConsultor,
  DEBUG_FILE,
};
