/**
 * Espelho do lote SIEG que roda no servidor.
 *
 * O lote não mora mais no navegador: o backend executa a fila e a tela só lê.
 * Este módulo guarda o último estado lido (pelo painel ou pelo SiegJobWatcher)
 * para os chips "· em andamento" e avisa quem estiver ouvindo.
 */
const ATIVOS = new Set(['rodando', 'parando']);
const EVENTO = 'ci:sieg-lote';

let ultimo = null;

export function loteSiegAtivo(lote) {
  return !!lote && ATIVOS.has(lote.status);
}

export function temSiegLoteAtivo() {
  return loteSiegAtivo(ultimo);
}

export function ultimoSiegLote() {
  return ultimo;
}

export function publicarSiegLote(lote) {
  ultimo = lote || null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENTO, { detail: ultimo }));
  }
}

/** @returns {() => void} cancelar */
export function ouvirSiegLote(fn) {
  if (typeof window === 'undefined') return () => {};
  const handler = (e) => fn(e.detail);
  window.addEventListener(EVENTO, handler);
  return () => window.removeEventListener(EVENTO, handler);
}

export function statusTerminalSieg(st) {
  return st === 'ok' || st === 'erro' || st === 'pausada' || st === 'interrompida';
}
