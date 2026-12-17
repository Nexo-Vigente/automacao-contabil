/**
 * Catalogo de modelos permitidos no Consultor (Anthropic + OpenAI).
 * UI mostra provedor + modo; backend usa id tecnico.
 */

const MODELOS = {
  'claude-opus-4-8': {
    id: 'claude-opus-4-8',
    nome: 'Opus 4.8',
    provedor: 'anthropic',
    grupo: 'opus',
    ordem: 1,
    contexto: 1000000,
    precoIn: 5,
    precoOut: 25,
    ocultoMenu: false,
  },
  'claude-opus-4-7': {
    id: 'claude-opus-4-7',
    nome: 'Opus 4.7',
    provedor: 'anthropic',
    grupo: 'opus',
    ordem: 2,
    contexto: 1000000,
    precoIn: 5,
    precoOut: 25,
    ocultoMenu: true,
  },
  'claude-opus-4-6': {
    id: 'claude-opus-4-6',
    nome: 'Opus 4.6',
    provedor: 'anthropic',
    grupo: 'opus',
    ordem: 3,
    contexto: 1000000,
    precoIn: 5,
    precoOut: 25,
    ocultoMenu: true,
  },
  'claude-sonnet-4-6': {
    id: 'claude-sonnet-4-6',
    nome: 'Sonnet 4.6',
    provedor: 'anthropic',
    grupo: 'sonnet',
    ordem: 4,
    contexto: 1000000,
    precoIn: 3,
    precoOut: 15,
    ocultoMenu: false,
  },
  'claude-haiku-4-5': {
    id: 'claude-haiku-4-5',
    nome: 'Haiku 4.5',
    provedor: 'anthropic',
    grupo: 'haiku',
    ordem: 5,
    contexto: 200000,
    precoIn: 1,
    precoOut: 5,
    ocultoMenu: false,
  },
  // A OpenAI aposentou gpt-5 / gpt-5-mini / gpt-5-nano em 11/12/2026 (404 "deprecated").
  // Os ids antigos (salvos em tenant.consultor_modelo e em linhas de uso) seguem valendo via ALIAS_OPENAI.
  'gpt-5.4': {
    id: 'gpt-5.4',
    nome: 'GPT-5.4',
    provedor: 'openai',
    grupo: 'gpt',
    ordem: 10,
    contexto: 128000,
    precoIn: 2.5,
    precoOut: 15,
    ocultoMenu: true,
  },
  'gpt-5.4-mini': {
    id: 'gpt-5.4-mini',
    nome: 'GPT-5.4 Mini',
    provedor: 'openai',
    grupo: 'gpt',
    ordem: 11,
    contexto: 128000,
    precoIn: 0.75,
    precoOut: 4.5,
    ocultoMenu: false,
  },
  'gpt-5.4-nano': {
    id: 'gpt-5.4-nano',
    nome: 'GPT-5.4 Nano',
    provedor: 'openai',
    grupo: 'gpt',
    ordem: 12,
    contexto: 400000,
    precoIn: 0.2,
    precoOut: 1.25,
    ocultoMenu: false,
  },
  'claude-opus-4-5': {
    id: 'claude-opus-4-5',
    nome: 'Opus 4.5',
    provedor: 'anthropic',
    ordem: 99,
    oculto: true,
    contexto: 200000,
    precoIn: 15,
    precoOut: 75,
  },
  'claude-sonnet-4-5': {
    id: 'claude-sonnet-4-5',
    nome: 'Sonnet 4.5',
    provedor: 'anthropic',
    ordem: 99,
    oculto: true,
    contexto: 200000,
    precoIn: 3,
    precoOut: 15,
  },
};

/** Rotulos comerciais (provedor + modo) - o contador ve isto, nao o id tecnico. */
const ROTULOS_UI = {
  'claude-haiku-4-5': {
    rotulo: 'Anthropic - Consulta rapida',
    rotuloCurto: 'Anthropic - Rapida',
    avisoCredito: false,
  },
  'claude-sonnet-4-6': {
    rotulo: 'Anthropic - Analise detalhada',
    rotuloCurto: 'Anthropic - Detalhada',
    avisoCredito: true,
  },
  'claude-opus-4-8': {
    rotulo: 'Anthropic - Maxima precisao',
    rotuloCurto: 'Anthropic - Maxima',
    avisoCredito: true,
  },
  'gpt-5.4-nano': {
    rotulo: 'OpenAI - Economico',
    rotuloCurto: 'OpenAI - Economico',
    avisoCredito: false,
  },
  'gpt-5.4-mini': {
    rotulo: 'OpenAI - Equilibrado',
    rotuloCurto: 'OpenAI - Equilibrado',
    avisoCredito: false,
  },
};

/** Ids aposentados pela OpenAI → sucessor. Mantém tenants/linhas antigas funcionando. */
const ALIAS_OPENAI = {
  'gpt-5': 'gpt-5.4',
  'gpt-5-mini': 'gpt-5.4-mini',
  'gpt-5-nano': 'gpt-5.4-nano',
};

/** Preço da época, só para custear linhas de uso gravadas com o id antigo. */
const PRECO_LEGADO = {
  'gpt-5': { precoIn: 1.25, precoOut: 10 },
  'gpt-5-mini': { precoIn: 0.25, precoOut: 2 },
  'gpt-5-nano': { precoIn: 0.05, precoOut: 0.4 },
};

function normalizarId(id) {
  const key = String(id || '').trim();
  return ALIAS_OPENAI[key] || key;
}

const PROVEDOR_LABEL = {
  anthropic: 'Anthropic (Claude)',
  openai: 'OpenAI (GPT)',
};

const segredos = require('../seguranca/segredos');

const PADRAO_CONFIG = normalizarId(segredos.obter('CONSULTOR_MODELO_PADRAO') || segredos.obter('OPENAI_MODEL', 'gpt-5.4-mini'));
const PADRAO = MODELOS[PADRAO_CONFIG]?.provedor === 'openai' ? PADRAO_CONFIG : 'gpt-5.4-mini';
const BUSCA_USD = Number(segredos.obter('CONSULTOR_PRECO_BUSCA', '0.01')) || 0.01;

function rotuloUi(idPedido) {
  const id = normalizarId(idPedido);
  const ui = ROTULOS_UI[id];
  if (ui) return ui;
  const m = MODELOS[id];
  if (!m) return { rotulo: id, rotuloCurto: id, avisoCredito: false };
  const prov = m.provedor === 'openai' ? 'OpenAI' : 'Anthropic';
  return { rotulo: `${prov} - ${m.nome}`, rotuloCurto: `${prov} - ${m.nome}`, avisoCredito: false };
}

function validar(id) {
  const key = normalizarId(id);
  if (MODELOS[key]) return MODELOS[key];
  if (MODELOS[PADRAO]) return MODELOS[PADRAO];
  return MODELOS['claude-haiku-4-5'];
}

function resolver(pedido, tenantModelo) {
  const id = pedido || tenantModelo || PADRAO;
  const modelo = validar(id);
  return modelo.provedor === 'openai' ? modelo : validar(PADRAO);
}

/**
 * Modelo econômico padrão. Tamanho da carteira não mede dificuldade da tarefa:
 * paginação e ferramentas cuidam de 20 ou 2.000 empresas sem trocar o modelo.
 */
function modeloRecomendadoPorFaixa(_maxCompanies) {
  return 'gpt-5.4-mini';
}

function provedorDe(id) {
  return validar(id).provedor || 'anthropic';
}

function estaDisponivel(catalogId, apiIds) {
  if (!apiIds || apiIds.size === 0) return true;
  const id = String(catalogId || '').trim();
  if (!id) return false;
  if (apiIds.has(id)) return true;
  for (const apiId of apiIds) {
    if (apiId === id || apiId.startsWith(`${id}-`)) return true;
  }
  return false;
}

function listar(idsPorProvedor = {}, opts = {}) {
  const debug = opts.debug === true;
  const anthropicIds = idsPorProvedor.anthropic;
  const openaiIds = idsPorProvedor.openai;

  let lista = Object.values(MODELOS)
    .filter((m) => {
      if (m.provedor !== 'openai') return false;
      if (m.oculto) return debug;
      if (m.ocultoMenu) return debug;
      return true;
    })
    .sort((a, b) => a.ordem - b.ordem);

  if (anthropicIds?.size || openaiIds?.size) {
    lista = lista.filter((m) => {
      const ids = m.provedor === 'openai' ? openaiIds : anthropicIds;
      if (!ids || ids.size === 0) return m.provedor === 'anthropic';
      return estaDisponivel(m.id, ids);
    });
  }

  return lista.map((m, i) => {
    const ui = rotuloUi(m.id);
    const item = {
      id: m.id,
      nome: m.nome,
      rotulo: ui.rotulo,
      rotuloCurto: ui.rotuloCurto,
      avisoCredito: ui.avisoCredito,
      provedor: m.provedor,
      provedorLabel: PROVEDOR_LABEL[m.provedor] || m.provedor,
      grupo: m.grupo,
      contexto: m.contexto,
      atalho: String(i + 1),
    };
    if (debug) {
      item.precoIn = m.precoIn;
      item.precoOut = m.precoOut;
      item.ocultoMenu = !!m.ocultoMenu;
      item.oculto = !!m.oculto;
    }
    return item;
  });
}

function listarAnthropic(apiIds) {
  return listar({ anthropic: apiIds });
}

function resolverDisponivel(pedido, tenantModelo, idsPorProvedor = {}) {
  const candidato = resolver(pedido, tenantModelo);
  const ids = candidato.provedor === 'openai'
    ? idsPorProvedor.openai
    : idsPorProvedor.anthropic;

  if (!ids || ids.size === 0 || estaDisponivel(candidato.id, ids)) {
    return candidato;
  }

  const visiveis = listar(idsPorProvedor);
  if (visiveis.length) {
    const hit = visiveis.find((m) => m.id === candidato.id);
    return validar(hit?.id || visiveis[0].id);
  }
  return candidato;
}

/** True se o provedor tem chave configurada (.env ou SECRETS_FILE). */
function chaveDisponivel(provedor, slug) {
  if (provedor === 'openai') return !!segredos.chaveOpenai(slug);
  return !!segredos.chaveAnthropic(slug);
}

/** True em dev local ou quando CONSULTOR_DEBUG_MODELOS=on — expõe modelos ocultos no menu. */
function modoDebugModelos() {
  return process.env.NODE_ENV === 'development' || process.env.CONSULTOR_DEBUG_MODELOS === 'on';
}

/** Lista só modelos cujo provedor tem chave no ambiente. */
function listarComChaves(slug, idsPorProvedor = {}, opts = {}) {
  const debug = opts.debug === true || modoDebugModelos();
  return listar(idsPorProvedor, { debug }).filter((m) => chaveDisponivel('openai', slug));
}

/**
 * Resolve modelo pedido → fallback automático se a chave do provedor não existir.
 * Essencial no Nexo Automação Contábil local (single-tenant): só OpenAI no .env → não tenta Anthropic.
 */
function resolverComChaves(pedido, tenantModelo, slug, idsPorProvedor = {}) {
  let m = resolverDisponivel(pedido, tenantModelo, idsPorProvedor);
  if (chaveDisponivel(m.provedor, slug)) return m;

  const visiveis = listarComChaves(slug, idsPorProvedor);
  if (visiveis.length) return validar(visiveis[0].id);

  return validar('gpt-5.4-mini');
}

function custoDeLinha(l, modeloId) {
  const bruto = String(modeloId || l.modelo || '').trim();
  const m = PRECO_LEGADO[bruto] || validar(bruto);
  const c = (Number(l.tokens_in) / 1e6) * m.precoIn
    + (Number(l.tokens_out) / 1e6) * m.precoOut
    + Number(l.buscas_web || 0) * BUSCA_USD;
  return Math.round(c * 10000) / 10000;
}

/** Payload extra para /config (rotulo do modelo ativo). */
function metaUi(modeloId) {
  const ui = rotuloUi(modeloId);
  const m = validar(modeloId);
  return {
    rotulo: ui.rotulo,
    rotuloCurto: ui.rotuloCurto,
    avisoCredito: ui.avisoCredito,
    provedorLabel: PROVEDOR_LABEL[m.provedor],
  };
}

module.exports = {
  MODELOS,
  PADRAO,
  BUSCA_USD,
  validar,
  resolver,
  resolverDisponivel,
  resolverComChaves,
  chaveDisponivel,
  listarComChaves,
  modoDebugModelos,
  provedorDe,
  estaDisponivel,
  listar,
  listarAnthropic,
  custoDeLinha,
  modeloRecomendadoPorFaixa,
  metaUi,
  rotuloUi,
};
