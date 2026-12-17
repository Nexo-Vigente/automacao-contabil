/**
 * Catálogo de entitlements por escritório — fonte da verdade para provisionamento,
 * middleware de rotas (O9-C) e filtros de UI Hub/Sidebar (O9-D).
 *
 * Grupos:
 * - **sempre** (A): injetados em todo tenant; não entram em `--modulos`.
 * - **cerebro** (B): paridade cerebro-contabil (hub enxuto + sidebar).
 * - **extra** (C): módulos desktop além do cerebro; liberáveis por plano.
 *
 * **Auditoria ≠ regime (sem OR de prefixo):**
 * - Docs/status/upload → só `/fiscal/auditoria/*` → módulo `auditoria`
 * - Transmitir Serpro → `/fiscal/pgdas|das|apuracao|mei` → `simples` / `lucro_presumido` / `mei`
 */

/** @typedef {'sempre' | 'cerebro' | 'extra'} GrupoModulo */

/**
 * @typedef {Object} EntitlementModulo
 * @property {string} id
 * @property {string} label
 * @property {GrupoModulo} grupo
 * @property {boolean} sempre
 * @property {string[]} rotasApi Prefixos sob `/api` (O9-C)
 * @property {string|null} [hubTab] id da aba no Empresa Hub (`EmpresaHub.tabsParaEmpresa`)
 * @property {string|null} [sidebarHref] rota na Sidebar (O9-D)
 * @property {string} [descricao]
 */

/** Pacotes comerciais gravados em `escritorios.pacote`. */
const PACOTES = Object.freeze({
  CEREBRO: 'cerebro',
  COMPLETO: 'completo',
  CUSTOM: 'custom',
});

/** @type {EntitlementModulo[]} */
const CATALOGO = [
  // ── Grupo A — sempre liberados ──────────────────────────────────────────
  {
    id: 'base',
    label: 'Plataforma mínima',
    grupo: 'sempre',
    sempre: true,
    rotasApi: ['/empresas', '/quadro', '/pipeline', '/escritorio', '/fiscal/status', '/fiscal/serpro-consumo-hoje', '/fiscal/dashboard-agenda', '/fiscal/obrigacoes-mes', '/fiscal/carteira'],
    hubTab: null,
    sidebarHref: '/empresas-hub',
    descricao: 'Empresas Hub, cadastro CNPJ, quadro Trello, pipeline comercial',
  },
  {
    id: 'configuracao',
    label: 'Configuração',
    grupo: 'sempre',
    sempre: true,
    rotasApi: ['/empresas'],
    hubTab: 'config',
    sidebarHref: null,
    descricao: 'Aba Configuração — dados cadastrais da empresa',
  },
  {
    id: 'cps',
    label: 'Gerar CPS',
    grupo: 'sempre',
    sempre: true,
    rotasApi: ['/cps'],
    hubTab: null,
    sidebarHref: null,
    descricao: 'Modal CPS (Contrato de Prestação de Serviços)',
  },
  {
    id: 'distrato',
    label: 'Gerar distrato',
    grupo: 'sempre',
    sempre: true,
    rotasApi: ['/distrato'],
    hubTab: null,
    sidebarHref: null,
    descricao: 'Modal distrato de encerramento',
  },
  {
    id: 'carta_migracao',
    label: 'Carta migração',
    grupo: 'sempre',
    sempre: true,
    rotasApi: ['/carta-migracao'],
    hubTab: null,
    sidebarHref: null,
    descricao: 'Carta migração do contador anterior',
  },

  // ── Grupo B — padrão cerebro-contabil ───────────────────────────────────
  {
    id: 'faturamento',
    label: 'Faturamento',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/fiscal/faturamento'],
    hubTab: 'faturamento',
    sidebarHref: null,
    descricao: 'Receitas, importação XML/API, curvas e relatórios',
  },
  {
    id: 'auditoria',
    label: 'Auditoria fiscal',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/fiscal/auditoria'],
    hubTab: 'auditoria',
    sidebarHref: null,
    descricao: 'Aba Auditoria — docs/status/upload/sync em /fiscal/auditoria (SN sync, LP MIT, MEI gerar-guia).',
  },
  {
    id: 'reforma',
    label: 'Reforma tributária',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/reforma'],
    hubTab: 'reforma',
    sidebarHref: null,
    descricao: 'Simulação e documentos da reforma (IBS/CBS)',
  },
  {
    id: 'auditoria_fiscal',
    label: 'Auditoria Fiscal',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/auditoria-fiscal'],
    hubTab: 'auditoria-fiscal',
    sidebarHref: null,
    descricao: 'Tipagem A/B/C das notas (NCM × CNAE × descrição) — distinto da aba Auditoria de upload',
  },
  {
    id: 'classificacao_produtos',
    label: 'Classificação de Produtos',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/classificacao-produtos'],
    hubTab: 'classificacao-produtos',
    sidebarHref: null,
    descricao: 'Planilha de cadastro: NCM + fiscais + reforma (perfil da empresa)',
  },
  {
    id: 'financeiro',
    label: 'Financeiro',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/financeiro'],
    hubTab: null,
    sidebarHref: '/financeiro',
    descricao: 'MRR, honorários e CPS da carteira',
  },
  {
    id: 'consultor',
    label: 'Consultor IA',
    grupo: 'cerebro',
    sempre: false,
    rotasApi: ['/consultor'],
    hubTab: null,
    sidebarHref: '/consultor',
    descricao: 'Assistente contábil com ferramentas',
  },

  // ── Grupo C — extras desktop ────────────────────────────────────────────
  {
    id: 'simples',
    label: 'Simples Nacional',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/fiscal/pgdas', '/fiscal/das', '/fiscal/das-painel'],
    hubTab: 'simples',
    sidebarHref: null,
    descricao: 'PGDAS, gerar DAS Serpro, DEFIS — plano Nexo Automação Contábil (não inclui docs da aba Auditoria)',
  },
  {
    id: 'lucro_presumido',
    label: 'Lucro Presumido / Real',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/fiscal/apuracao', '/fiscal/efd-contribuicoes'],
    hubTab: 'lucro',
    sidebarHref: null,
    descricao: 'Apuração LP/LR, MIT, DCTFWeb, EFD — sem docs da aba Auditoria',
  },
  {
    id: 'mei',
    label: 'MEI',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/fiscal/mei'],
    hubTab: 'mei',
    sidebarHref: null,
    descricao: 'Guia MEI, CCMEI, DASN — sem docs da aba Auditoria',
  },
  {
    id: 'contabilidade',
    label: 'Contabilidade',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/contabilidade'],
    hubTab: 'contabilidade',
    sidebarHref: null,
    descricao: 'Plano de contas, extrato, SPED, integração fiscal',
  },
  {
    id: 'esocial',
    label: 'e-Social',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/esocial'],
    hubTab: 'esocial',
    sidebarHref: null,
    descricao: 'Folha, pró-labore, transmissão eSocial',
  },
  {
    id: 'notas',
    label: 'Emissor NFS-e',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/fiscal/nfse'],
    hubTab: 'notas',
    sidebarHref: null,
    descricao: 'Emissão e importação de notas fiscais',
  },
  {
    id: 'situacao_fiscal',
    label: 'Situação fiscal',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/fiscal/situacao'],
    hubTab: 'situacao',
    sidebarHref: null,
    descricao: 'Consulta situação cadastral Serpro',
  },
  {
    id: 'caixa_postal',
    label: 'Caixa postal RFB',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/fiscal/caixa-postal'],
    hubTab: 'caixa-postal',
    sidebarHref: null,
    descricao: 'Mensagens da caixa postal eletrônica',
  },
  {
    id: 'telegram',
    label: 'Robô Telegram',
    grupo: 'extra',
    sempre: false,
    rotasApi: ['/telegram'],
    hubTab: null,
    sidebarHref: null,
    descricao: 'Digest de obrigações e notificações Telegram',
  },
];

const MODULOS_BY_ID = Object.fromEntries(CATALOGO.map((m) => [m.id, m]));

const MODULOS_SEMPRE = CATALOGO.filter((m) => m.sempre).map((m) => m.id);

const MODULOS_PADRAO_CEREBRO = [
  ...MODULOS_SEMPRE,
  'faturamento',
  'auditoria',
  'reforma',
  'auditoria_fiscal',
  'classificacao_produtos',
  'financeiro',
  'consultor',
];

const MODULOS_COMPLETOS = [
  ...MODULOS_PADRAO_CEREBRO,
  'simples',
  'lucro_presumido',
  'mei',
  'contabilidade',
  'esocial',
  'notas',
  'situacao_fiscal',
  'caixa_postal',
  'telegram',
];

/**
 * Default de provisionamento = todos os módulos. A instalação é do próprio escritório:
 * nada fica travado. Pacote menor só com `--modulos cerebro` ou lista explícita.
 */
const MODULOS_DEFAULT_PROVISION = MODULOS_COMPLETOS;

const IDS_MODULOS = CATALOGO.map((m) => m.id);

/** IDs legados (pré-O9) ainda aceitos em `escritorios.modulos`. */
const LEGACY_IDS = ['fiscal'];

/** Montagens em routes/index.js que exigem middleware de entitlement (O9-C). */
const MONTAGENS_ENTITLEMENT = [
  '/fiscal',
  '/cps',
  '/distrato',
  '/carta-migracao',
  '/esocial',
  '/contabilidade',
  '/reforma',
  '/auditoria-fiscal',
  '/telegram',
  '/financeiro',
  '/consultor',
];

/** @type {{ prefix: string, modulos: string[] }[]} */
let _mapaPrefixosApi = null;

function buildMapaPrefixosApi() {
  if (_mapaPrefixosApi) return _mapaPrefixosApi;
  const byPrefix = new Map();
  for (const mod of CATALOGO) {
    for (const prefix of mod.rotasApi) {
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, new Set());
      byPrefix.get(prefix).add(mod.id);
    }
  }
  _mapaPrefixosApi = [...byPrefix.entries()]
    .map(([prefix, ids]) => ({ prefix, modulos: [...ids] }))
    .sort((a, b) => b.prefix.length - a.prefix.length);
  return _mapaPrefixosApi;
}

/**
 * @param {string} path
 * @param {string} prefix
 */
function pathMatchesPrefixApi(path, prefix) {
  if (path === prefix) return true;
  if (path.startsWith(`${prefix}/`)) return true;
  if (!prefix.endsWith('/') && path.startsWith(`${prefix}-`)) return true;
  return false;
}

/**
 * Resolve módulos exigidos para um path completo sob `/api`.
 * Prefixo mais longo ganha — sem pós-filtro por regex.
 * @param {string} apiPath
 * @returns {string[]|null} null = sem restrição catalogada (libera)
 */
function resolverModulosParaRotaApi(apiPath) {
  const path = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  for (const { prefix, modulos } of buildMapaPrefixosApi()) {
    if (pathMatchesPrefixApi(path, prefix)) return modulos;
  }
  return null;
}

/**
 * Pacote comercial a partir do atalho de `--modulos` no provisionar.
 * @param {string|null|undefined} raw
 * @returns {'cerebro'|'completo'|'custom'}
 */
function resolverPacoteProvisionamento(raw) {
  if (raw == null || raw === '') return PACOTES.COMPLETO;
  const s = String(raw).trim().toLowerCase();
  if (s === 'cerebro' || s === 'padrao' || s === 'default') return PACOTES.CEREBRO;
  if (s === 'completos' || s === 'completo' || s === 'all') return PACOTES.COMPLETO;
  return PACOTES.CUSTOM;
}

function getModulo(id) {
  return MODULOS_BY_ID[id] || null;
}

function listModulosPorGrupo(grupo) {
  return CATALOGO.filter((m) => m.grupo === grupo);
}

module.exports = {
  CATALOGO,
  PACOTES,
  MODULOS_BY_ID,
  MODULOS_SEMPRE,
  MODULOS_PADRAO_CEREBRO,
  MODULOS_COMPLETOS,
  MODULOS_DEFAULT_PROVISION,
  IDS_MODULOS,
  LEGACY_IDS,
  MONTAGENS_ENTITLEMENT,
  buildMapaPrefixosApi,
  resolverModulosParaRotaApi,
  resolverPacoteProvisionamento,
  getModulo,
  listModulosPorGrupo,
};
