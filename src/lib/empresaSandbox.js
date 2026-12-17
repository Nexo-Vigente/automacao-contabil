/**
 * Empresas MOCK/sandbox — toggle na carteira (localStorage).
 * Espelha backend/utils/empresa-sandbox.js para filtro no frontend.
 */

export const STORAGE_MOSTRAR_MOCK = 'nexo-mostrar-empresas-mock';

export function lerMostrarEmpresasMock() {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(STORAGE_MOSTRAR_MOCK) === 'true';
  } catch (_) {
    return false;
  }
}

export function gravarMostrarEmpresasMock(valor) {
  try {
    localStorage.setItem(STORAGE_MOSTRAR_MOCK, valor ? 'true' : 'false');
  } catch (_) {}
}

/** Detecta cartão/empresa de teste (usa is_sandbox da API ou heurística). */
export function cartaoEhSandbox(c) {
  if (!c) return false;
  if (c.is_sandbox === true) return true;

  const cnpj = String(c.cnpj || '').replace(/\D/g, '');
  if (cnpj.length === 14 && /^0{11}/.test(cnpj)) return true;

  const nome = `${c.nome_fantasia || ''} ${c.razao_social || ''} ${c.titulo || ''}`.toUpperCase();
  if (/\bMOCK\b/.test(nome)) return true;

  return false;
}

/** Filtra lista do rail/quadro — por padrão oculta sandbox. */
export function filtrarCartoesPorMock(cartoes, mostrarMock) {
  if (!Array.isArray(cartoes)) return [];
  if (mostrarMock) return cartoes;
  return cartoes.filter((c) => !cartaoEhSandbox(c));
}

/** Filtra colunas do kanban (cada coluna tem cartoes[]). */
export function filtrarQuadroPorMock(colunas, mostrarMock) {
  if (!Array.isArray(colunas)) return [];
  if (mostrarMock) return colunas;
  return colunas.map((col) => ({
    ...col,
    cartoes: (col.cartoes || []).filter((c) => !cartaoEhSandbox(c)),
  }));
}
