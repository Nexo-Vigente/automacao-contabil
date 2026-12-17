'use client';

/**
 * Janela flutuante para cartões livres: arrastar, redimensionar, minimizar, notas + comentários.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { SecaoComentarios } from '@/components/EmpresaCardDetail/EmpresaCardDetail';
import EtiquetasCartaoPicker from '@/components/EmpresasQuadro/EtiquetasCartaoPicker';
import '@/components/EmpresaCardDetail/EmpresaCardDetail.css';
import {
  clmLayoutPadrao, lerLayoutSalvo, limitarLayout, salvarLayout,
} from '@/components/EmpresasQuadro/cartaoLivreLayout';
import './CartaoLivreModal.css';

const SALVAR_DEBOUNCE_MS = 700;

export default function CartaoLivreModal({
  cartao,
  layoutInicial,
  zIndex = 9985,
  semOverlay = false,
  onFocar,
  onMinimizar,
  onFechar,
  onLayoutChange,
  onAtualizado,
  onEtiquetasChange,
}) {
  const [titulo, setTitulo] = useState(cartao?.titulo || '');
  const [nota, setNota] = useState(cartao?.nota || '');
  const [etiquetas, setEtiquetas] = useState(cartao?.etiquetas_manuais || []);
  const [comentarios, setComentarios] = useState([]);
  const [comentariosLoading, setComentariosLoading] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [salvoEm, setSalvoEm] = useState(null);
  const [layout, setLayout] = useState(layoutInicial || clmLayoutPadrao);
  const [arrastando, setArrastando] = useState(false);
  const [redimensionando, setRedimensionando] = useState(false);
  const [editandoTitulo, setEditandoTitulo] = useState(false);
  const salvarTimer = useRef(null);
  const tituloInputRef = useRef(null);
  const notaInicial = useRef(cartao?.nota || '');
  const tituloInicial = useRef(cartao?.titulo || '');
  const layoutRef = useRef(layout);
  const notaRef = useRef(nota);
  const tituloRef = useRef(titulo);
  const cartaoId = cartao?.id;

  layoutRef.current = layout;
  notaRef.current = nota;
  tituloRef.current = titulo;

  useEffect(() => {
    setEtiquetas(cartao?.etiquetas_manuais || []);
  }, [cartao?.etiquetas_manuais, cartaoId]);

  useEffect(() => {
    if (layoutInicial) {
      setLayout(layoutInicial);
      return;
    }
    if (!cartaoId) return;
    setLayout(limitarLayout(lerLayoutSalvo(cartaoId) || clmLayoutPadrao()));
  }, [cartaoId, layoutInicial]);

  useEffect(() => {
    if (!cartaoId) return;
    setComentariosLoading(true);
    contabilService.getComentariosCartao(cartaoId)
      .then((data) => setComentarios(Array.isArray(data) ? data : []))
      .catch(() => setComentarios([]))
      .finally(() => setComentariosLoading(false));

    contabilService.getCartaoLivre(cartaoId)
      .then((data) => {
        if (!data) return;
        setTitulo(data.titulo || '');
        setNota(String(data.nota || '').replace(/^empresa-tarefa:\d+\n?/, ''));
        tituloInicial.current = data.titulo || '';
        notaInicial.current = String(data.nota || '').replace(/^empresa-tarefa:\d+\n?/, '');
      })
      .catch(() => {});
  }, [cartaoId]);

  const persistir = useCallback(async (patch) => {
    if (!cartaoId) return;
    setSalvando(true);
    try {
      const atualizado = await contabilService.atualizarCartaoLivre(cartaoId, patch);
      if (atualizado?.titulo != null) {
        tituloInicial.current = atualizado.titulo;
        setTitulo(atualizado.titulo);
      }
      if (atualizado?.nota != null) {
        const visivel = String(atualizado.nota).replace(/^empresa-tarefa:\d+\n?/, '');
        notaInicial.current = visivel;
        setNota(visivel);
      }
      setSalvoEm(Date.now());
      onAtualizado?.(atualizado);
    } catch {
      /* silencioso */
    } finally {
      setSalvando(false);
    }
  }, [cartaoId, onAtualizado]);

  const flushSalvar = useCallback(async () => {
    if (salvarTimer.current) {
      clearTimeout(salvarTimer.current);
      salvarTimer.current = null;
    }
    const t = tituloRef.current.trim() || 'Cartão sem título';
    const n = notaRef.current;
    if (t === tituloInicial.current && n === notaInicial.current) return;
    await persistir({ titulo: t, nota: n });
  }, [persistir]);

  function agendarSalvar(patch) {
    if (salvarTimer.current) clearTimeout(salvarTimer.current);
    salvarTimer.current = setTimeout(() => {
      persistir(patch);
    }, SALVAR_DEBOUNCE_MS);
  }

  useEffect(() => () => {
    if (salvarTimer.current) clearTimeout(salvarTimer.current);
  }, []);

  function salvarLayoutAtual() {
    salvarLayout(cartaoId, layoutRef.current);
    onLayoutChange?.(layoutRef.current);
  }

  function handleNotaChange(valor) {
    setNota(valor);
    agendarSalvar({ nota: valor, titulo: tituloRef.current });
  }

  function handleTituloBlur() {
    setEditandoTitulo(false);
    const t = titulo.trim() || 'Cartão sem título';
    setTitulo(t);
    if (t === tituloInicial.current) return;
    if (salvarTimer.current) clearTimeout(salvarTimer.current);
    persistir({ titulo: t, nota });
  }

  useEffect(() => {
    if (editandoTitulo && tituloInputRef.current) {
      tituloInputRef.current.focus();
      tituloInputRef.current.select();
    }
  }, [editandoTitulo]);

  function refreshComentarios() {
    if (!cartaoId) return;
    contabilService.getComentariosCartao(cartaoId)
      .then((data) => setComentarios(Array.isArray(data) ? data : []))
      .catch(() => {});
  }

  async function handleMinimizar() {
    await flushSalvar();
    salvarLayoutAtual();
    onMinimizar?.();
  }

  async function handleFechar() {
    await flushSalvar();
    salvarLayoutAtual();
    onFechar?.();
  }

  function iniciarArrastar(e) {
    if (e.button !== 0) return;
    if (editandoTitulo) return;
    if (e.target.closest('button, textarea, a, input')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...layoutRef.current };
    setArrastando(true);

    function mover(ev) {
      const next = limitarLayout({
        ...orig,
        x: orig.x + ev.clientX - startX,
        y: orig.y + ev.clientY - startY,
      });
      setLayout(next);
      layoutRef.current = next;
    }
    function soltar() {
      setArrastando(false);
      document.removeEventListener('pointermove', mover);
      document.removeEventListener('pointerup', soltar);
      salvarLayoutAtual();
    }
    document.addEventListener('pointermove', mover);
    document.addEventListener('pointerup', soltar);
  }

  function iniciarRedimensionar(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...layoutRef.current };
    setRedimensionando(true);

    function mover(ev) {
      const next = limitarLayout({
        ...orig,
        w: orig.w + ev.clientX - startX,
        h: orig.h + ev.clientY - startY,
      });
      setLayout(next);
      layoutRef.current = next;
    }
    function soltar() {
      setRedimensionando(false);
      document.removeEventListener('pointermove', mover);
      document.removeEventListener('pointerup', soltar);
      salvarLayoutAtual();
    }
    document.addEventListener('pointermove', mover);
    document.addEventListener('pointerup', soltar);
  }

  if (!cartao) return null;

  const salvoLabel = salvando
    ? 'Salvando…'
    : salvoEm && Date.now() - salvoEm < 4000
      ? 'Salvo'
      : null;

  const janela = (
    <div
      className={`clm-modal${arrastando ? ' clm-modal--dragging' : ''}${redimensionando ? ' clm-modal--resizing' : ''}${semOverlay ? ' clm-modal--flutuante' : ''}`}
      style={{
        left: layout.x,
        top: layout.y,
        width: layout.w,
        height: layout.h,
        zIndex,
      }}
      onPointerDown={() => onFocar?.()}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-labelledby={`clm-titulo-${cartaoId}`}
    >
      <header
        className="clm-header"
        onPointerDown={iniciarArrastar}
        title="Arraste para mover · duplo clique no título para editar"
      >
        {editandoTitulo ? (
          <input
            ref={tituloInputRef}
            id={`clm-titulo-${cartaoId}`}
            type="text"
            className="clm-titulo-input"
            value={titulo}
            onChange={(e) => setTitulo(e.target.value)}
            onBlur={handleTituloBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                setTitulo(tituloInicial.current);
                setEditandoTitulo(false);
              }
            }}
            onPointerDown={(e) => e.stopPropagation()}
            placeholder="Título do cartão"
          />
        ) : (
          <span
            id={`clm-titulo-${cartaoId}`}
            className="clm-titulo-text"
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditandoTitulo(true);
            }}
          >
            {titulo.trim() || 'Cartão sem título'}
          </span>
        )}
        <div className="clm-header__acoes">
          <button
            type="button"
            className="clm-btn-icon"
            onClick={handleMinimizar}
            onPointerDown={(e) => e.stopPropagation()}
            title="Minimizar"
            aria-label="Minimizar"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <button
            type="button"
            className="clm-btn-icon clm-fechar"
            onClick={handleFechar}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label="Fechar"
          >
            ×
          </button>
        </div>
      </header>

      <div className="clm-body ui-scroll-y">
        <section className="clm-secao clm-secao--etiquetas">
          <EtiquetasCartaoPicker
            cartaoId={cartaoId}
            etiquetasManuais={etiquetas}
            onEtiquetasChange={(list) => {
              setEtiquetas(list);
              onEtiquetasChange?.(list);
              onAtualizado?.({ etiquetas_manuais: list });
            }}
          />
        </section>

        <section className="clm-secao clm-secao--nota">
          <div className="clm-secao__head">
            <h3 className="clm-secao__titulo">Notas</h3>
            {salvoLabel && <span className="clm-salvo">{salvoLabel}</span>}
          </div>
          <textarea
            className="clm-nota ui-scroll-y"
            placeholder="Escreva listas, ideias, checklists…"
            value={nota}
            onChange={(e) => handleNotaChange(e.target.value)}
          />
        </section>

        <section className="clm-secao clm-secao--comentarios">
          <SecaoComentarios
            cartaoId={cartaoId}
            comentarios={comentarios}
            loading={comentariosLoading}
            onRefresh={refreshComentarios}
            compact
          />
        </section>
      </div>

      <div
        className="clm-resize"
        onPointerDown={iniciarRedimensionar}
        title="Arraste para redimensionar"
        aria-hidden="true"
      />
    </div>
  );

  if (semOverlay) return janela;

  return (
    <div className="clm-overlay" onClick={handleFechar} role="presentation">
      {janela}
    </div>
  );
}
