/** Rota única dos módulos por empresa. */
export const HUB_PATH = '/empresas-hub';

/**
 * Monta URL do Empresas Hub com aba e filtros opcionais.
 * @param {{ tab?: string, empresa?: string|number, ano?: string|number, mes?: string|number, view?: string, aba?: string, competencia?: string }} params
 */
export function hubUrl(params = {}) {
  const p = new URLSearchParams();
  const { tab, empresa, ano, mes, view, aba, competencia, foco } = params;
  if (tab) p.set('tab', tab);
  if (empresa != null && empresa !== '') p.set('empresa', String(empresa));
  if (ano != null && ano !== '') p.set('ano', String(ano));
  if (mes != null && mes !== '') p.set('mes', String(mes));
  if (view) p.set('view', view);
  if (aba) p.set('aba', aba);
  if (competencia) p.set('competencia', competencia);
  if (foco) p.set('foco', foco);
  const qs = p.toString();
  return qs ? `${HUB_PATH}?${qs}` : HUB_PATH;
}

/** Redirect server-side: preserva query string relevante e define a aba. */
export function hubRedirectUrl(tab, searchParams = {}) {
  return hubUrl({
    tab,
    empresa: searchParams.empresa,
    ano: searchParams.ano,
    mes: searchParams.mes,
    view: searchParams.view,
    aba: searchParams.aba,
    competencia: searchParams.competencia,
  });
}
