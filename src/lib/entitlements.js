/**
 * Entitlements no frontend — espelha backend/nucleo/entitlements/catalogo.js (hubTab ↔ módulo).
 * Fonte: GET /api/tenant/info → modulos + pacote.
 */

/** Grupo A — sempre visíveis (não filtrar). */
export const MODULOS_SEMPRE = ['base', 'configuracao', 'cps', 'distrato', 'carta_migracao'];

/** Pacotes comerciais (coluna escritorios.pacote). */
export const PACOTES = {
  CEREBRO: 'cerebro',
  COMPLETO: 'completo',
  CUSTOM: 'custom',
};

/** id da aba Empresa Hub → entitlement id */
export const HUB_TAB_MODULO = {
  config: 'configuracao',
  simples: 'simples',
  lucro: 'lucro_presumido',
  auditoria: 'auditoria',
  mei: 'mei',
  reforma: 'reforma',
  'auditoria-fiscal': 'auditoria_fiscal',
  'classificacao-produtos': 'classificacao_produtos',
  contabilidade: 'contabilidade',
  esocial: 'esocial',
  faturamento: 'faturamento',
  notas: 'notas',
  situacao: 'situacao_fiscal',
  'caixa-postal': 'caixa_postal',
};

/** Labels para exibição — espelha backend/nucleo/entitlements/catalogo.js */
export const MODULO_LABELS = {
  base: 'Plataforma mínima',
  configuracao: 'Configuração',
  cps: 'Gerar CPS',
  distrato: 'Gerar distrato',
  carta_migracao: 'Carta migração',
  faturamento: 'Faturamento',
  auditoria: 'Auditoria fiscal',
  reforma: 'Reforma tributária',
  auditoria_fiscal: 'Auditoria Fiscal',
  classificacao_produtos: 'Classificação de Produtos',
  financeiro: 'Financeiro',
  consultor: 'Consultor IA',
  simples: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido / Real',
  mei: 'MEI',
  contabilidade: 'Contabilidade',
  esocial: 'e-Social',
  notas: 'Emissor NFS-e',
  situacao_fiscal: 'Situação fiscal',
  caixa_postal: 'Caixa postal RFB',
  telegram: 'Robô Telegram',
  fiscal: 'Fiscal (legado)',
};

/** @param {string} id */
export function labelModulo(id) {
  return MODULO_LABELS[id] || id;
}

/**
 * @param {string[]|null|undefined} modulos
 * @param {string} modulo
 */
export function tenantTemModulo(modulos, modulo) {
  if (!modulo || modulo === 'base') return true;
  if (MODULOS_SEMPRE.includes(modulo)) return true;
  const lista = Array.isArray(modulos) ? modulos : [];
  if (lista.includes(modulo)) return true;
  if (modulo === 'fiscal') {
    return lista.includes('fiscal')
      || ['simples', 'lucro_presumido', 'mei'].some((m) => lista.includes(m));
  }
  if (modulo === 'auditoria_fiscal' && lista.includes('reforma')) return true;
  return false;
}

/**
 * @param {string} hubTabId
 * @param {string[]|null|undefined} modulos
 */
export function hubTabVisivel(hubTabId, modulos) {
  const mod = HUB_TAB_MODULO[hubTabId];
  if (!mod) return true;
  return tenantTemModulo(modulos, mod);
}

/**
 * @param {{ id: string, label: string }[]} tabs
 * @param {string[]|null|undefined} modulos
 */
export function filtrarTabsHub(tabs, modulos) {
  if (!Array.isArray(tabs)) return [];
  return tabs.filter((t) => hubTabVisivel(t.id, modulos));
}

/**
 * Pacote Cérebro = coluna `pacote` explícita (não inferir por ausência de módulos).
 * @param {string|null|undefined} pacote
 * @returns {boolean}
 */
export function tenantPacoteCerebro(pacote) {
  return String(pacote || '') === PACOTES.CEREBRO;
}

/**
 * Os 3 modelos de CPS só aparecem se o slug estiver em
 * NEXT_PUBLIC_CPS_TRES_VARIANTES_SLUGS. Vazio = um modelo só (`cps_ci`).
 * @param {string|null|undefined} slug
 * @returns {boolean}
 */
export function tenantTemTresModelosCps(slug) {
  const s = String(slug || '').toLowerCase().trim();
  if (!s) return false;
  const raw = (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_CPS_TRES_VARIANTES_SLUGS)
    || '';
  const allow = String(raw)
    .split(',')
    .map((x) => x.toLowerCase().trim())
    .filter(Boolean);
  return allow.includes(s);
}
