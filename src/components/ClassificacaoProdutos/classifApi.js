'use client';

import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';

/** Base da API deste módulo. */
export function classifUrl(path) {
  const p = path.startsWith('/') ? path : `/${path}`;
  return getApiUrl(`/api/classificacao-produtos${p}`);
}

export function classifFetch(path, options = {}) {
  const headers = getApiHeaders(options.headers || {});
  // FormData: o browser define o boundary — não forçar Content-Type
  if (typeof FormData !== 'undefined' && options.body instanceof FormData) {
    delete headers['Content-Type'];
  }
  return fetch(classifUrl(path), {
    credentials: 'include',
    ...options,
    headers,
  });
}
