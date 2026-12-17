/**
 * Modelos OpenAI (Assistente de Leis) — apenas IDs que respondem em POST /v1/chat/completions
 * (validado com `npm run test:openai-leis-models` na API real).
 *
 * Excluídos: legado/deprecados, *-pro exclusivos de /v1/responses, snapshots inacessíveis.
 * Custo: (prompt_tokens/1e6)*inputUsd + (completion_tokens/1e6)*outputUsd (USD / 1M, standard).
 */

const segredos = require('../nucleo/seguranca/segredos');

/** Top 5 — nomes e traço (só modelos presentes na lista abaixo) */
const OPENAI_MODELOS_TOP5 = [
  {
    id: 'o1',
    nome: 'o1',
    caracteristica:
      'Raciocínio avançado em problemas difíceis; útil para interpretação complexa de normas. Custo por token mais alto.',
  },
  {
    id: 'gpt-5.4',
    nome: 'gpt-5.4',
    caracteristica:
      'Linha mais recente da família GPT-5 com bom equilíbrio de contexto e qualidade para textos longos.',
  },
  {
    id: 'gpt-5.2',
    nome: 'gpt-5.2',
    caracteristica:
      'Alta qualidade geral e explicações estruturadas; etapa abaixo do 5.4 em preço.',
  },
  {
    id: 'gpt-4.1',
    nome: 'gpt-4.1',
    caracteristica:
      'Série 4.1 estável e previsível; ótima para resumos e comentários jurídicos rotineiros.',
  },
  {
    id: 'gpt-4o',
    nome: 'gpt-4o',
    caracteristica:
      'Multimodal, muito usado em produção; forte relação qualidade/custo no dia a dia.',
  },
];

/**
 * Lista canônica (preço referência standard — ajuste se a OpenAI mudar a tabela).
 * Ordem será reordenada por inputUsd decrescente.
 */
const RAW = [
  { id: 'gpt-4-0613', inputUsd: 30, outputUsd: 60, descShort: 'Snapshot GPT-4 (ainda aceito em chat).' },
  { id: 'o1', inputUsd: 15, outputUsd: 60, descShort: 'Raciocínio o1; chat completions.' },
  { id: 'gpt-4-turbo-2024-04-09', inputUsd: 10, outputUsd: 30, descShort: 'GPT-4 Turbo (abril/24).' },
  { id: 'gpt-4o-2024-05-13', inputUsd: 5, outputUsd: 15, descShort: 'GPT-4o snapshot maio/24.' },
  { id: 'gpt-4o', inputUsd: 2.5, outputUsd: 10, descShort: 'Multimodal; padrão forte.' },
  { id: 'gpt-5.4', inputUsd: 2.5, outputUsd: 15, descShort: 'Série 5.4; contexto amplo.' },
  { id: 'gpt-4.1', inputUsd: 2, outputUsd: 8, descShort: 'Melhoria da linha 4.x.' },
  { id: 'o3', inputUsd: 2, outputUsd: 8, descShort: 'Raciocínio o3.' },
  { id: 'gpt-5.2', inputUsd: 1.75, outputUsd: 14, descShort: 'Alta qualidade série 5.2.' },
  { id: 'gpt-5', inputUsd: 1.25, outputUsd: 10, descShort: 'Base da série GPT-5.' },
  { id: 'gpt-5.1', inputUsd: 1.25, outputUsd: 10, descShort: 'Intermediário na família 5.x.' },
  { id: 'o3-mini', inputUsd: 1.1, outputUsd: 4.4, descShort: 'Raciocínio o3 compacto.' },
  { id: 'o4-mini', inputUsd: 1.1, outputUsd: 4.4, descShort: 'Raciocínio o4 compacto.' },
  { id: 'gpt-3.5-turbo-1106', inputUsd: 1, outputUsd: 2, descShort: 'GPT-3.5 snapshot 06/11.' },
  { id: 'gpt-5.4-mini', inputUsd: 0.75, outputUsd: 4.5, descShort: '5.4 econômico.' },
  { id: 'gpt-3.5-turbo', inputUsd: 0.5, outputUsd: 1.5, descShort: '3.5 chat clássico.' },
  { id: 'gpt-3.5-turbo-0125', inputUsd: 0.5, outputUsd: 1.5, descShort: '3.5 atualizado (jan/25 ref.).' },
  { id: 'gpt-4.1-mini', inputUsd: 0.4, outputUsd: 1.6, descShort: '4.1 leve e rápido.' },
  { id: 'gpt-5-mini', inputUsd: 0.25, outputUsd: 2, descShort: '5.x barato; bom custo/benefício.' },
  { id: 'gpt-5.4-nano', inputUsd: 0.2, outputUsd: 1.25, descShort: '5.4 mínimo custo.' },
  { id: 'gpt-4o-mini', inputUsd: 0.15, outputUsd: 0.6, descShort: 'Padrão econômico; ótimo default.' },
  { id: 'gpt-4.1-nano', inputUsd: 0.1, outputUsd: 0.4, descShort: 'Volume alto, tarefas simples.' },
  { id: 'gpt-5-nano', inputUsd: 0.05, outputUsd: 0.4, descShort: 'Entrada mais barata da série 5.' },
];

const ALLOWED = new Set(RAW.map((r) => r.id));

const PRICING_BY_ID = Object.fromEntries(
  RAW.map((r) => [r.id, { inputUsd: r.inputUsd, outputUsd: r.outputUsd }])
);

const SORTED = [...RAW].sort((a, b) => {
  if (b.inputUsd !== a.inputUsd) return b.inputUsd - a.inputUsd;
  return String(a.id).localeCompare(String(b.id));
});

const TOP5_IDS = new Set(OPENAI_MODELOS_TOP5.map((m) => m.id));
const TOP5_CARAC = Object.fromEntries(
  OPENAI_MODELOS_TOP5.map((m) => [m.id, m.caracteristica])
);

const DISPLAY = SORTED.map((r) => {
  const emDestaque = TOP5_IDS.has(r.id);
  const carac = TOP5_CARAC[r.id] || null;
  const label = emDestaque ? `★ ${r.id} — ${r.descShort}` : `${r.id} — ${r.descShort}`;
  const optionTitle = emDestaque && carac ? `${r.id}: ${carac}` : `${r.id} — ${r.descShort}`;
  return {
    id: r.id,
    inputUsd: r.inputUsd,
    outputUsd: r.outputUsd,
    descShort: r.descShort,
    caracteristica: carac,
    emDestaque,
    label,
    optionTitle,
  };
});

function estimateCostUsd(modelId, usage) {
  if (!usage) return 0;
  const pr = PRICING_BY_ID[modelId] || { inputUsd: 0, outputUsd: 0 };
  const pt = Math.max(0, parseInt(usage.prompt_tokens, 10) || 0);
  const ct = Math.max(0, parseInt(usage.completion_tokens, 10) || 0);
  return (pt / 1e6) * pr.inputUsd + (ct / 1e6) * pr.outputUsd;
}

function getDefaultModelId() {
  const env =
    (segredos.obter('OPENAI_LEIS_ASSISTENTE_MODEL') && segredos.obter('OPENAI_LEIS_ASSISTENTE_MODEL').trim()) ||
    (segredos.obter('OPENAI_MODEL') && segredos.obter('OPENAI_MODEL').trim()) ||
    '';
  if (env && ALLOWED.has(env)) return env;
  return 'gpt-4o-mini';
}

function resolveModelId(requested) {
  const s = String(requested || '').trim();
  if (s && ALLOWED.has(s)) return s;
  return getDefaultModelId();
}

function listModelsForClient() {
  return {
    defaultModel: getDefaultModelId(),
    models: DISPLAY,
  };
}

const OPENAI_LEIS_ASSISTENTE_MODEL_IDS = Array.from(ALLOWED);

module.exports = {
  OPENAI_LEIS_ASSISTENTE_MODEL_IDS,
  listModelsForClient,
  getDefaultModelId,
  resolveModelId,
  estimateCostUsd,
  OPENAI_MODELOS_TOP5,
};
