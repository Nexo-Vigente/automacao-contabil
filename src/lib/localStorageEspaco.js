/**
 * Liberação de espaço no localStorage (cota do navegador).
 * Auth (auth_token / auth_user) e tema ficam preservados por padrão.
 * Sessões SIEG (lote vivo/arquivo + unitário) NUNCA entram na limpeza —
 * apagar no meio do job/histórico parece “bug” e quebra a experiência.
 */

const PRESERVAR = new Set(['auth_token', 'auth_user', 'ci-theme']);

/** Prefixos de sessão SIEG — preservar mesmo com forceAll. */
const PRESERVAR_PREFIXOS = [
  'ci_sieg_lote_sessao_',
  'ci_sieg_lote_arquivo_',
  'ci_sieg_unit_sessao_',
];

export function isQuotaExceededError(err) {
  if (!err) return false;
  const msg = String(err.message || err || '');
  return (
    err.name === 'QuotaExceededError'
    || err.code === 22
    || err.code === 1014
    || /quota|exceeded|setItem/i.test(msg)
  );
}

function devePreservarChave(k, forceAll) {
  if (PRESERVAR_PREFIXOS.some((p) => k.startsWith(p))) return true;
  if (!forceAll && PRESERVAR.has(k)) return true;
  return false;
}

/**
 * Remove caches/rascunhos do domínio. Não remove login nem tema (salvo forceAll).
 * Não remove sessões SIEG (lote/unitário), mesmo com forceAll.
 * @returns {{ removidas: number }}
 */
export function liberarEspacoLocalStorage({ forceAll = false } = {}) {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { removidas: 0 };
  }
  let removidas = 0;
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k) keys.push(k);
  }
  for (const k of keys) {
    if (devePreservarChave(k, forceAll)) continue;
    try {
      localStorage.removeItem(k);
      removidas += 1;
    } catch (_) { /* ignore */ }
  }
  return { removidas };
}

/** Grava auth; se estourar cota, limpa caches e tenta de novo. */
export function persistAuthLocal(jwtToken, userData) {
  const userJson = JSON.stringify(userData || {});
  const write = () => {
    localStorage.setItem('auth_token', jwtToken);
    localStorage.setItem('auth_user', userJson);
  };
  try {
    write();
    return { ok: true, liberou: false };
  } catch (err) {
    if (!isQuotaExceededError(err)) throw err;
    liberarEspacoLocalStorage({ forceAll: false });
    try {
      write();
      return { ok: true, liberou: true };
    } catch (err2) {
      const e = new Error(
        'Armazenamento do navegador cheio. Clique em “Liberar espaço no navegador” e entre de novo.',
      );
      e.code = 'STORAGE_QUOTA';
      e.cause = err2;
      throw e;
    }
  }
}
