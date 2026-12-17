'use client';

import { useState, useEffect } from 'react';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
import { PACOTES } from '@/lib/entitlements';

/**
 * Fallback = pacote Cérebro (abas Config/Faturamento/Auditoria/Reforma).
 * Só substitui quando `/api/tenant/info` vem **provisionado** com lista real.
 * Se a API falhar ou vier sem provisionar, NÃO esconde as abas.
 */
const DEFAULT_MODULOS = [
  'base',
  'configuracao',
  'cps',
  'distrato',
  'carta_migracao',
  'faturamento',
  'auditoria',
  'reforma',
  'financeiro',
  'consultor',
];

/**
 * Lista de entitlements + pacote + slug do escritório (GET /api/tenant/info).
 * @returns {{ modulos: string[], pacote: string, slug: string, loading: boolean }}
 */
export default function useTenantModulos() {
  const [modulos, setModulos] = useState(DEFAULT_MODULOS);
  const [pacote, setPacote] = useState(PACOTES.CEREBRO);
  const [slug, setSlug] = useState('');
  const [ambienteDemo, setAmbienteDemo] = useState(false);
  const [demoSeedVersion, setDemoSeedVersion] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch(getApiUrl('/api/tenant/info'), {
      headers: getApiHeaders(),
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (cancelled) return;
        if (d?.provisionado === true && Array.isArray(d?.modulos) && d.modulos.length) {
          setModulos(d.modulos);
        }
        if (d?.pacote) setPacote(String(d.pacote));
        if (d?.slug) setSlug(String(d.slug).toLowerCase().trim());
        setAmbienteDemo(d?.ambienteDemo === true);
        setDemoSeedVersion(d?.demoSeedVersion || null);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  return { modulos, pacote, slug, ambienteDemo, demoSeedVersion, loading };
}
