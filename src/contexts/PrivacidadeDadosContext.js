/**
 * Contexto global — ocultar dados sensíveis na interface (modo print/demo).
 * Persiste em localStorage e aplica atributos no <html>.
 *
 * Modos de máscara:
 * - asteriscos (padrão): ********
 * - blur: desfoque
 * - disc: pontos estilo banco
 */

'use client';

import { createContext, useContext, useState, useEffect, useCallback } from 'react';

const STORAGE_OCULTAR = 'ci-ocultar-dados';
const STORAGE_MASCARA = 'ci-mascara-dados';

/** @typedef {'asteriscos' | 'blur' | 'disc'} ModoMascara */

const MODOS_MASCARA = /** @type {const} */ (['asteriscos', 'blur', 'disc']);

const LABEL_MODO = {
  asteriscos: 'asteriscos (********)',
  blur: 'desfoque (blur)',
  disc: 'pontos (••••)',
};

const PrivacidadeDadosContext = createContext(null);

function aplicarAtributosHtml(ocultar, modoMascara) {
  if (typeof document === 'undefined') return;
  if (ocultar) {
    document.documentElement.setAttribute('data-ocultar-dados', '1');
  } else {
    document.documentElement.removeAttribute('data-ocultar-dados');
  }
  document.documentElement.setAttribute('data-mascara-dados', modoMascara);
}

function lerOcultarPersistido() {
  try {
    return localStorage.getItem(STORAGE_OCULTAR) === '1';
  } catch {
    return false;
  }
}

/** @returns {ModoMascara} */
function lerMascaraPersistida() {
  try {
    const v = localStorage.getItem(STORAGE_MASCARA);
    if (MODOS_MASCARA.includes(v)) return v;
  } catch {}
  return 'blur';
}

export function PrivacidadeDadosProvider({ children }) {
  const [ocultar, setOcultarState] = useState(false);
  const [modoMascara, setModoMascaraState] = useState('blur');
  const [inicializado, setInicializado] = useState(false);

  useEffect(() => {
    setOcultarState(lerOcultarPersistido());
    setModoMascaraState(lerMascaraPersistida());
    setInicializado(true);
  }, []);

  useEffect(() => {
    if (!inicializado) return;
    aplicarAtributosHtml(ocultar, modoMascara);
  }, [ocultar, modoMascara, inicializado]);

  const setOcultar = useCallback((valor) => {
    setOcultarState(valor);
    try {
      localStorage.setItem(STORAGE_OCULTAR, valor ? '1' : '0');
    } catch {}
  }, []);

  const setModoMascara = useCallback((modo) => {
    if (!MODOS_MASCARA.includes(modo)) return;
    setModoMascaraState(modo);
    try {
      localStorage.setItem(STORAGE_MASCARA, modo);
    } catch {}
  }, []);

  const alternar = useCallback(() => {
    setOcultarState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_OCULTAR, next ? '1' : '0');
      } catch {}
      return next;
    });
  }, []);

  const ciclarModoMascara = useCallback(() => {
    setModoMascaraState((prev) => {
      const idx = MODOS_MASCARA.indexOf(prev);
      const next = MODOS_MASCARA[(idx + 1) % MODOS_MASCARA.length];
      try {
        localStorage.setItem(STORAGE_MASCARA, next);
      } catch {}
      return next;
    });
  }, []);

  return (
    <PrivacidadeDadosContext.Provider
      value={{
        ocultar,
        modoMascara,
        setOcultar,
        setModoMascara,
        alternar,
        ciclarModoMascara,
        labelModo: LABEL_MODO[modoMascara] || LABEL_MODO.asteriscos,
      }}
    >
      {children}
    </PrivacidadeDadosContext.Provider>
  );
}

export function usePrivacidadeDados() {
  const ctx = useContext(PrivacidadeDadosContext);
  if (!ctx) {
    throw new Error('usePrivacidadeDados deve ser usado dentro de PrivacidadeDadosProvider');
  }
  return ctx;
}

/**
 * Retorna texto mascarado quando o modo privacidade está ativo.
 * @param {string|number|null|undefined} valor
 * @param {boolean} ocultar
 * @param {string} [placeholder='********']
 */
export function mascararSeOculto(valor, ocultar, placeholder = '********') {
  if (ocultar) return placeholder;
  if (valor == null || valor === '') return '—';
  return String(valor);
}
