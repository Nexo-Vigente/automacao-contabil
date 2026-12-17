'use client';

import { useState, useEffect } from 'react';
import contabilService from '@/services/contabilService';
import { useAuth } from '@/contexts/AuthContext';

export function formatCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** Empresas da carteira + status Serpro (páginas fiscais autenticadas). */
export function useFiscalPage() {
  const { token, loading: authLoading } = useAuth();
  const [empresas, setEmpresas] = useState([]);
  const [serproStatus, setSerproStatus] = useState(null);

  useEffect(() => {
    if (authLoading || !token) return;
    contabilService
      .getEmpresas({ onRevalidate: (list) => setEmpresas(Array.isArray(list) ? list : []) })
      .then((list) => setEmpresas(Array.isArray(list) ? list : []))
      .catch(() => setEmpresas([]));
    contabilService
      .getFiscalSerproStatus()
      .then(setSerproStatus)
      .catch(() => setSerproStatus(null));
  }, [token, authLoading]);

  return { token, authLoading, empresas, serproStatus };
}
