'use client';

import { useEffect, useRef, useState } from 'react';

/** Tempo minimo (ms) para indicadores transitorios - evita flash em tools rapidas. */
export const MIN_INDICADOR_MS = 400;

/**
 * Mantem visivel por pelo menos `ms` apos desligar - suaviza piscadas no stream.
 * @param {boolean} ativo
 * @param {number} [ms=400]
 */
export function useMinimoVisivel(ativo, ms = MIN_INDICADOR_MS) {
  const [visivel, setVisivel] = useState(ativo);
  const ativoRef = useRef(ativo);

  useEffect(() => {
    ativoRef.current = ativo;
    if (ativo) {
      setVisivel(true);
      return undefined;
    }
    const t = setTimeout(() => {
      if (!ativoRef.current) setVisivel(false);
    }, ms);
    return () => clearTimeout(t);
  }, [ativo, ms]);

  return visivel;
}
