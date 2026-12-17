/**
 * Rascunho local da declaração PGDAS-D por empresa (localStorage).
 * Apenas dados do formulário e prévia — sem token, PDF ou credenciais.
 */
const PREFIX = '3dcont_pgdas_draft_';

export const PGDAS_DRAFT_VERSION = 1;

function draftKey(empresaId) {
  return `${PREFIX}${empresaId}`;
}

/** Remove campos pesados ou sensíveis da prévia antes de persistir. */
export function sanitizePrevia(previa) {
  if (!previa || typeof previa !== 'object') return null;
  const clone = { ...previa };
  delete clone.pdf;
  delete clone.recibo;
  delete clone.declaracao;
  if (clone.dados && typeof clone.dados === 'object') {
    const dados = { ...clone.dados };
    delete dados.pdf;
    delete dados.recibo;
    clone.dados = dados;
  }
  return clone;
}

export function readPgdasDraft(empresaId) {
  if (empresaId == null) return null;
  try {
    const raw = localStorage.getItem(draftKey(empresaId));
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (draft?.version !== PGDAS_DRAFT_VERSION) return null;
    return draft;
  } catch {
    return null;
  }
}

export function writePgdasDraft(empresaId, draft) {
  if (empresaId == null || !draft) return;
  try {
    localStorage.setItem(draftKey(empresaId), JSON.stringify(draft));
  } catch {
    // quota / modo privado
  }
}

export function clearPgdasDraft(empresaId) {
  if (empresaId == null) return;
  try {
    localStorage.removeItem(draftKey(empresaId));
  } catch {
    // ignore
  }
}

export function hasPgdasDraft(empresaId) {
  return !!readPgdasDraft(empresaId);
}
