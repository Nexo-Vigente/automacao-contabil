/**
 * Controle local do CPS por empresa (gerado / assinado) — localStorage.
 */
const prefix = '3dcont_cps_meta_';
const draftPrefix = '3dcont_cps_draft_';

/** Versão do JSON salvo em readCpsDraft / writeCpsDraft. */
export const CPS_DRAFT_VERSION = 1;

/**
 * Rascunho do formulário "Gerar CPS" por empresa (localStorage).
 */
export function readCpsDraft(empresaId) {
  if (empresaId == null) return null;
  try {
    const raw = localStorage.getItem(`${draftPrefix}${empresaId}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function writeCpsDraft(empresaId, draft) {
  if (empresaId == null) return;
  try {
    localStorage.setItem(`${draftPrefix}${empresaId}`, JSON.stringify(draft));
  } catch {
    // quota / private mode
  }
}

export function readCpsMeta(empresaId) {
  if (empresaId == null) return null;
  try {
    const raw = localStorage.getItem(`${prefix}${empresaId}`);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return {
      generatedAt: o.generatedAt || null,
      signedAt: o.signedAt || null,
    };
  } catch {
    return null;
  }
}

export function writeCpsMeta(empresaId, patch) {
  if (empresaId == null) return;
  const prev = readCpsMeta(empresaId) || {};
  const next = { ...prev, ...patch };
  localStorage.setItem(`${prefix}${empresaId}`, JSON.stringify(next));
}

export function markCpsGenerated(empresaId) {
  writeCpsMeta(empresaId, { generatedAt: new Date().toISOString() });
}

export function markCpsSigned(empresaId) {
  writeCpsMeta(empresaId, { signedAt: new Date().toISOString() });
}

export function clearCpsSigned(empresaId) {
  writeCpsMeta(empresaId, { signedAt: null });
}

const returnSocioPrefix = '3dcont_cps_return_socio_';

/** Após cadastrar sócio na Configuração, reabrir CPS com dados do QSA. */
export function setCpsReturnAfterSocio(empresaId) {
  if (empresaId == null) return;
  try {
    localStorage.setItem(`${returnSocioPrefix}${empresaId}`, '1');
  } catch {
    // ignore
  }
}

export function readCpsReturnAfterSocio(empresaId) {
  if (empresaId == null) return false;
  try {
    return localStorage.getItem(`${returnSocioPrefix}${empresaId}`) === '1';
  } catch {
    return false;
  }
}

export function clearCpsReturnAfterSocio(empresaId) {
  if (empresaId == null) return;
  try {
    localStorage.removeItem(`${returnSocioPrefix}${empresaId}`);
  } catch {
    // ignore
  }
}
