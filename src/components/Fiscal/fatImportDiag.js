/**
 * Diagnóstico do import — sobvive à queda da aba via sessionStorage.
 * No DevTools: filtre por [FAT-IMPORT]. Depois de cair, reabra e veja
 * o aviso "último passo antes da queda".
 */

const KEY = 'fat-import-diag-v1';
const HIST_KEY = 'fat-import-diag-hist-v1';
const HIST_MAX = 40;

function memSnap() {
  try {
    const m = performance && performance.memory;
    if (!m) return null;
    return {
      usedMB: Math.round(m.usedJSHeapSize / 1048576),
      totalMB: Math.round(m.totalJSHeapSize / 1048576),
      limMB: Math.round(m.jsHeapSizeLimit / 1048576),
    };
  } catch {
    return null;
  }
}

function lerHist() {
  try {
    const raw = sessionStorage.getItem(HIST_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * @param {string} step
 * @param {Record<string, unknown>} [extra]
 */
export function fatImportDiag(step, extra = {}) {
  const entry = {
    step: String(step || '?'),
    at: new Date().toISOString(),
    mem: memSnap(),
    ...extra,
  };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(entry));
    const hist = lerHist();
    hist.push(entry);
    while (hist.length > HIST_MAX) hist.shift();
    sessionStorage.setItem(HIST_KEY, JSON.stringify(hist));
  } catch {
    /* quota / private mode */
  }
  // eslint-disable-next-line no-console
  console.log('[FAT-IMPORT]', entry.step, entry);
  return entry;
}

/** Chamar 1× ao montar o painel — se a aba caiu, mostra o último passo. */
export function fatImportDiagAoMontar() {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const last = JSON.parse(raw);
    if (!last?.step) return null;
    // eslint-disable-next-line no-console
    console.warn(
      '[FAT-IMPORT] Último passo antes de recarregar/cair:',
      last.step,
      last
    );
    const hist = lerHist();
    if (hist.length) {
      // eslint-disable-next-line no-console
      console.warn('[FAT-IMPORT] Histórico (últimos passos):', hist.slice(-15));
    }
    return last;
  } catch {
    return null;
  }
}
