'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Feedback na pilha global inferior, junto dos avisos de consumo e dos demais módulos.
 */
export default function SerproFeedback({ items = [], onDismiss, onItemClick, className = '' }) {
  const [host, setHost] = useState(null);
  useEffect(() => {
    setHost(document.getElementById('ci-toast-host'));
  }, []);
  useEffect(() => {
    const auto = items.filter((i) => i.autoCloseMs > 0);
    if (!auto.length) return undefined;
    const minMs = Math.min(...auto.map((i) => i.autoCloseMs));
    const t = setTimeout(() => {
      auto.forEach((i) => onDismiss?.(i.id));
    }, minMs);
    return () => clearTimeout(t);
  }, [items, onDismiss]);

  if (!items.length || !host) return null;

  return createPortal(
    <div className={`serpro-feedback${className ? ` ${className}` : ''}`} role="status" aria-live="polite">
      {items.map((item) => (
        <article
          key={item.id}
          className={`serpro-feedback__card serpro-feedback__card--${item.tipo || 'info'}${onItemClick ? ' serpro-feedback__card--click' : ''}`}
          onClick={onItemClick ? () => onItemClick(item) : undefined}
          onKeyDown={onItemClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onItemClick(item); } } : undefined}
          role={onItemClick ? 'button' : undefined}
          tabIndex={onItemClick ? 0 : undefined}
        >
          <div className="serpro-feedback__body">
            {item.titulo && <p className="serpro-feedback__title">{item.titulo}</p>}
            <p className="serpro-feedback__text">{item.mensagem}</p>
            {item.detalhe && <p className="serpro-feedback__detail">{item.detalhe}</p>}
          </div>
          <button
            type="button"
            className="serpro-feedback__close"
            onClick={(e) => { e.stopPropagation(); onDismiss?.(item.id); }}
            aria-label="Fechar"
          >
            ×
          </button>
        </article>
      ))}
    </div>,
    host
  );
}

export function criarFeedbackSerpro(mensagem, opts = {}) {
  return {
    id: opts.id || `serpro-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tipo: opts.tipo || 'info',
    titulo: opts.titulo || null,
    mensagem,
    detalhe: opts.detalhe || null,
    autoCloseMs: opts.autoCloseMs ?? (opts.tipo === 'success' ? 8000 : opts.tipo === 'info' ? 10000 : 0),
  };
}
