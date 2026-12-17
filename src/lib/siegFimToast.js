/**
 * Toast único ao terminar job SIEG (dedupe por jobId).
 * Usado pelo modal/lote montados e pelo SiegJobWatcher (fora do Faturamento).
 */
import { notificarToast } from '@/components/Toast/Toast';

const TOAST_PREFIX = 'ci_sieg_toast_feito_';
const LOTE_TOAST_PREFIX = 'ci_sieg_lote_toast_feito_';

export function truncarNomeSieg(nome, max = 60) {
  const s = String(nome || '').trim();
  if (!s) return 'Empresa';
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 1))}…`;
}

function contadoresDeResumo(resumo) {
  const r = resumo && typeof resumo === 'object' ? resumo : {};
  return {
    baixados: Number(r.baixados ?? r.baixadas ?? 0) || 0,
    salvos: Number(r.salvos ?? r.entraram ?? 0) || 0,
    duplicadas: Number(r.duplicadas ?? r.jaExistiam ?? 0) || 0,
    falhas: Number(r.falhas ?? r.erros ?? 0) || 0,
  };
}

function fraseContadores(c) {
  return `${c.baixados} baixadas · ${c.salvos} entraram · ${c.duplicadas} já existiam · ${c.falhas} erros`;
}

/**
 * @returns {{ mensagem: string, tipo: 'sucesso'|'erro' }}
 */
export function formatarMsgFimSieg({ empresaNome, resumo, estado } = {}) {
  const nome = truncarNomeSieg(empresaNome);
  const c = contadoresDeResumo(resumo);
  const cont = fraseContadores(c);
  const st = String(estado || '');

  if (st === 'abortado') {
    return { mensagem: `SIEG · ${nome}: interrompida — ${cont}`, tipo: 'sucesso' };
  }
  if (st === 'interrompido' || st === '404') {
    return {
      mensagem: `SIEG · ${nome}: interrompida — sessão perdida no servidor`,
      tipo: 'erro',
    };
  }
  const soErrosGraves = (c.falhas > 0 && !(c.salvos > 0)) || st === 'erro';
  return {
    mensagem: `SIEG · ${nome}: finalizou — ${cont}`,
    tipo: soErrosGraves ? 'erro' : 'sucesso',
  };
}

export function jaToastouSiegJob(jobId) {
  if (typeof window === 'undefined' || !jobId) return false;
  const key = `${TOAST_PREFIX}${String(jobId)}`;
  try {
    if (sessionStorage.getItem(key)) return true;
  } catch { /* ignore */ }
  try {
    if (localStorage.getItem(key)) return true;
  } catch { /* ignore */ }
  return false;
}

export function marcarToastSiegJob(jobId) {
  if (typeof window === 'undefined' || !jobId) return;
  const key = `${TOAST_PREFIX}${String(jobId)}`;
  const val = String(Date.now());
  try { sessionStorage.setItem(key, val); } catch { /* ignore */ }
  try { localStorage.setItem(key, val); } catch { /* ignore */ }
}

/**
 * Dispara toast uma vez por jobId.
 * @returns {boolean} true se disparou
 */
export function notificarFimSieg({ jobId, empresaNome, resumo, estado } = {}) {
  if (typeof window === 'undefined' || !jobId) return false;
  if (jaToastouSiegJob(jobId)) return false;
  marcarToastSiegJob(jobId);
  const { mensagem, tipo } = formatarMsgFimSieg({ empresaNome, resumo, estado });
  notificarToast(mensagem, tipo);
  return true;
}

/**
 * Resumo do lote no fim (só se N > 1). Dedup por chave de lote.
 */
export function notificarFimLoteSieg({ loteKey, total, okCount, erroCount } = {}) {
  if (typeof window === 'undefined') return false;
  const n = Number(total) || 0;
  if (n <= 1) return false;
  const key = `${LOTE_TOAST_PREFIX}${String(loteKey || 'lote')}`;
  try {
    if (sessionStorage.getItem(key) || localStorage.getItem(key)) return false;
  } catch { /* ignore */ }
  const val = String(Date.now());
  try { sessionStorage.setItem(key, val); } catch { /* ignore */ }
  try { localStorage.setItem(key, val); } catch { /* ignore */ }
  const ok = Number(okCount) || 0;
  const er = Number(erroCount) || 0;
  notificarToast(
    `SIEG Lote: ${n}/${n} empresas · ${ok} ok · ${er} com erro/interrompida`,
    er > 0 && ok === 0 ? 'erro' : 'sucesso',
  );
  return true;
}
