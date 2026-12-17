'use client';

/**
 * Temas da plataforma: só Claro e Escuro.
 * Personalizado / logo de escritório foram removidos da casca.
 */

import { useEffect, useState } from 'react';

const ICONS = {
  light: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  ),
  dark: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  ),
};

const THEMES = [
  { id: 'light', label: 'Claro', title: 'Tema claro' },
  { id: 'dark', label: 'Escuro', title: 'Tema escuro' },
];

const TEMAS_VALIDOS = new Set(['light', 'dark']);

function limparCoresMarca() {
  try {
    const el = document.documentElement;
    el.style.removeProperty('--marca-primaria');
    el.style.removeProperty('--marca-barra');
    el.style.removeProperty('--marca-accent');
    el.style.removeProperty('--marca-on-accent');
    el.style.removeProperty('--marca-texto');
  } catch (_) { /* ignore */ }
}

/** Legado custom/personalizado/premium → claro. */
function normalizarTema(raw) {
  if (raw === 'premium' || raw === 'claro' || raw === 'custom' || raw === 'personalizado') return 'light';
  if (raw === 'escuro') return 'dark';
  return TEMAS_VALIDOS.has(raw) ? raw : 'light';
}

export function aplicarTema(id) {
  const tema = normalizarTema(id);
  try { localStorage.setItem('ci-theme', tema); } catch {}
  document.documentElement.setAttribute('data-theme', tema);
  limparCoresMarca();
  window.dispatchEvent(new CustomEvent('ci-theme-change', { detail: { theme: tema } }));
  return tema;
}

export default function ThemeSwitcher() {
  const [theme, setTheme] = useState('light');

  useEffect(() => {
    let saved = 'light';
    try {
      saved = normalizarTema(
        localStorage.getItem('ci-theme')
          || document.documentElement.getAttribute('data-theme')
          || 'light',
      );
    } catch {}
    setTheme(saved);
    document.documentElement.setAttribute('data-theme', saved);
    limparCoresMarca();
  }, []);

  const apply = (id) => {
    setTheme(aplicarTema(id));
  };

  return (
    <div className="ci-theme-switch" role="group" aria-label="Tema da plataforma">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`ci-theme-switch__btn ${theme === t.id ? 'is-active' : ''}`}
          title={t.title}
          aria-label={t.title}
          aria-pressed={theme === t.id}
          onClick={() => apply(t.id)}
        >
          {ICONS[t.id]}
        </button>
      ))}
    </div>
  );
}
