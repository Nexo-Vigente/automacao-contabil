/**
 * URL base da API.
 */
function getApiBaseUrl() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin;
    if (origin.includes('127.0.0.1')) {
      return 'http://127.0.0.1:1201';
    }
    if (origin.includes('localhost')) {
      return 'http://localhost:1201';
    }
    return origin.replace(/\/$/, '');
  }
  return (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:1201').replace(/\/$/, '');
}

export const API_BASE_URL = typeof window !== 'undefined'
  ? getApiBaseUrl()
  : (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:1201').replace(/\/$/, '');

/** Preferir isto no browser — recalcula se a origem mudar (localhost ↔ 127.0.0.1). */
export function resolveApiBaseUrl() {
  return getApiBaseUrl();
}

export function getApiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

/**
 * Cabeçalhos para a API. Inclui Bearer quando há `auth_token` (mesma origem, browser).
 */
export function getApiHeaders(extra = {}) {
  if (typeof window === 'undefined') {
    return { ...extra };
  }
  try {
    const t = localStorage.getItem('auth_token');
    const tenantDev = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)
      ? localStorage.getItem('ci-dev-tenant-slug')
      : null;
    return {
      ...extra,
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
      ...(tenantDev ? { 'X-Tenant-Slug': tenantDev } : {}),
    };
  } catch {
    /* ignore */
  }
  return { ...extra };
}
