'use client';

/**
 * Chip minimizado do cartão livre — ícone de notas, arrastável, clique expande.
 */
import { useRef, useState } from 'react';
import {
  CLM_CHIP_W, CLM_CHIP_H, limitarChip, salvarChipPos,
} from '@/components/EmpresasQuadro/cartaoLivreLayout';
import './CartaoLivreChip.css';

export default function CartaoLivreChip({
  cartao, pos, zIndex = 9988, onFocar, onExpandir, onFechar, onPosChange,
}) {
  const [arrastando, setArrastando] = useState(false);
  const posRef = useRef(pos);
  const moveuRef = useRef(false);
  posRef.current = pos;

  const titulo = (cartao?.titulo || 'Notas').trim();

  function iniciarArrastar(e) {
    if (e.button !== 0) return;
    if (e.target.closest('.clm-chip__fechar')) return;
    onFocar?.();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...posRef.current };
    moveuRef.current = false;
    setArrastando(true);

    function mover(ev) {
      if (Math.abs(ev.clientX - startX) > 4 || Math.abs(ev.clientY - startY) > 4) {
        moveuRef.current = true;
      }
      const next = limitarChip({
        x: orig.x + ev.clientX - startX,
        y: orig.y + ev.clientY - startY,
      });
      onPosChange?.(next);
    }
    function soltar() {
      setArrastando(false);
      document.removeEventListener('pointermove', mover);
      document.removeEventListener('pointerup', soltar);
      salvarChipPos(cartao.id, posRef.current);
    }
    document.addEventListener('pointermove', mover);
    document.addEventListener('pointerup', soltar);
  }

  function handleClick() {
    if (moveuRef.current) return;
    onFocar?.();
    onExpandir?.();
  }

  return (
    <div
      className={`clm-chip${arrastando ? ' clm-chip--dragging' : ''}`}
      style={{ left: pos.x, top: pos.y, width: CLM_CHIP_W, height: CLM_CHIP_H, zIndex }}
      onPointerDown={iniciarArrastar}
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onExpandir?.(); } }}
      title={`${titulo} — clique para abrir, arraste para mover`}
    >
      <span className="clm-chip__icon" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
        </svg>
      </span>
      <span className="clm-chip__titulo">{titulo}</span>
      <button
        type="button"
        className="clm-chip__fechar"
        onClick={(e) => { e.stopPropagation(); onFechar?.(); }}
        onPointerDown={(e) => e.stopPropagation()}
        aria-label="Fechar notas"
      >
        ×
      </button>
    </div>
  );
}
