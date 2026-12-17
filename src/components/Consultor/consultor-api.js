/**
 * API do Consultor - sessoes no banco (fonte da verdade) + fallback localStorage.
 */

import { getApiUrl } from '@/utils/apiUrl';

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseJson(resp) {
  try { return await resp.json(); } catch { return null; }
}

/** Lista conversas do usuario no tenant. null = API indisponivel (sem migration). */
export async function listarConversas(token) {
  const resp = await fetch(getApiUrl('/api/consultor/conversas'), {
    headers: authHeaders(token),
  });
  if (resp.status === 500) return null;
  if (!resp.ok) return null;
  const j = await parseJson(resp);
  if (!j) return null;
  return { conversas: j.conversas || [], resumosUsuario: j.resumosUsuario || 0 };
}

export async function criarConversa(token, { id, titulo } = {}) {
  const resp = await fetch(getApiUrl('/api/consultor/conversas'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ id, titulo }),
  });
  if (!resp.ok) return null;
  const j = await parseJson(resp);
  return j?.conversa || null;
}

export async function carregarConfig(token) {
  const resp = await fetch(getApiUrl('/api/consultor/config'), {
    headers: authHeaders(token),
  });
  if (!resp.ok) return null;
  return parseJson(resp);
}

export async function carregarMensagens(token, conversaId) {
  const resp = await fetch(getApiUrl(`/api/consultor/conversas/${conversaId}/mensagens`), {
    headers: authHeaders(token),
  });
  if (!resp.ok) return null;
  const j = await parseJson(resp);
  return j?.mensagens || [];
}

export async function renomearConversaApi(token, conversaId, titulo) {
  await fetch(getApiUrl(`/api/consultor/conversas/${conversaId}`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ titulo }),
  });
}

export async function apagarConversaApi(token, conversaId) {
  await fetch(getApiUrl(`/api/consultor/conversas/${conversaId}`), {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}
