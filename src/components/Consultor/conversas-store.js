/**
 * Store de conversas do Consultor — persistência local (localStorage).
 *
 * O quê: guarda as conversas (sessões) e as mensagens de cada uma no navegador,
 *        pra permanência estilo Claude Code (nova / trocar / renomear / apagar).
 * Por quê: o usuário fecha e reabre e as conversas continuam. (A sincronização com
 *          o BANCO é a próxima etapa da Fase 5 — ver docs/modulos/consultor.md §4.)
 * Como usar: import * as store from './conversas-store'.
 *
 * Estrutura:
 *  - ci-consultor-conversas : [{ id, titulo, criadoEm, atualizadoEm }]  (índice)
 *  - ci-consultor-msgs-<id> : [ ...mensagens ]                           (por conversa)
 *  - ci-consultor-ativa     : id da conversa aberta
 *
 * Tudo é defensivo: se o localStorage falhar, devolve vazio em vez de quebrar a tela.
 */

const IDX = 'ci-consultor-conversas';
const ATIVA = 'ci-consultor-ativa';
const msgsKey = (id) => `ci-consultor-msgs-${id}`;

function temWindow() { return typeof window !== 'undefined'; }

export function lerIndice() {
  if (!temWindow()) return [];
  try { return JSON.parse(localStorage.getItem(IDX)) || []; } catch { return []; }
}

export function salvarIndice(lista) {
  if (!temWindow()) return;
  try { localStorage.setItem(IDX, JSON.stringify(lista)); } catch { /* cota cheia: ignora */ }
}

export function lerMensagens(id) {
  if (!temWindow() || !id) return [];
  try { return JSON.parse(localStorage.getItem(msgsKey(id))) || []; } catch { return []; }
}

export function salvarMensagens(id, mensagens) {
  if (!temWindow() || !id) return;
  try { localStorage.setItem(msgsKey(id), JSON.stringify(mensagens || [])); } catch { /* ignora */ }
}

export function apagarMensagens(id) {
  if (!temWindow() || !id) return;
  try { localStorage.removeItem(msgsKey(id)); } catch { /* ignora */ }
}

export function lerAtiva() {
  if (!temWindow()) return null;
  try { return localStorage.getItem(ATIVA) || null; } catch { return null; }
}

export function salvarAtiva(id) {
  if (!temWindow()) return;
  try { localStorage.setItem(ATIVA, id || ''); } catch { /* ignora */ }
}

/** Cria o objeto (metadados) de uma nova conversa. */
export function novaConversa() {
  const agora = Date.now();
  const id = 'c' + agora.toString(36) + Math.random().toString(36).slice(2, 6);
  return { id, titulo: 'Nova conversa', criadoEm: agora, atualizadoEm: agora };
}

/** Título automático a partir da 1ª pergunta (curto). */
export function tituloDePergunta(texto) {
  const limpo = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!limpo) return 'Nova conversa';
  return limpo.length > 42 ? limpo.slice(0, 42).trim() + '…' : limpo;
}
