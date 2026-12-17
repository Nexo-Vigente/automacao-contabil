'use client';

import { useCallback, useEffect, useRef } from 'react';

export default function DocumentPreviewFrame({
  html,
  remountKey = 0,
  title = 'Preview do documento',
  className = 'doc-preview-frame',
  fitToWidth = false,
}) {
  const frameRef = useRef(null);
  const viewportRef = useRef(null);

  const ajustarAltura = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    try {
      const doc = frame.contentDocument;
      // Medir na largura natural do papel; ampliar a apresentação sem redistribuir o PDF.
      if (fitToWidth) frame.style.height = '0px';
      const h = Math.max(
        doc?.documentElement?.scrollHeight || 0,
        doc?.body?.scrollHeight || 0,
      );
      if (h > 0) frame.style.height = `${h + 8}px`;
      if (fitToWidth && viewportRef.current && frame.offsetWidth) {
        const escala = viewportRef.current.clientWidth / frame.offsetWidth;
        frame.style.transform = `scale(${escala})`;
        viewportRef.current.style.height = `${(h + 8) * escala}px`;
      }
    } catch (_) {
      /* Documento same-origin; mantém a altura mínima se o navegador bloquear. */
    }
  }, [fitToWidth]);

  useEffect(() => {
    ajustarAltura();
  }, [html, remountKey, ajustarAltura]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!fitToWidth || !viewport) return undefined;
    let largura = -1;
    const observer = new ResizeObserver(() => {
      if (viewport.clientWidth === largura) return;
      largura = viewport.clientWidth;
      ajustarAltura();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [fitToWidth, html, remountKey, ajustarAltura]);

  if (!html) return null;

  const frame = (
    <iframe
      key={`document-preview-${remountKey}`}
      ref={frameRef}
      className={className}
      title={title}
      style={fitToWidth ? {
        width: '230mm', maxWidth: 'none', minHeight: 0, margin: 0,
        transformOrigin: 'top left',
      } : undefined}
      srcDoc={html}
      sandbox="allow-same-origin"
      onLoad={ajustarAltura}
    />
  );
  return fitToWidth ? (
    <div ref={viewportRef} style={{ width: '100%', flex: '0 0 auto', overflow: 'hidden' }}>
      {frame}
    </div>
  ) : frame;
}
