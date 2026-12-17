'use client';

import { useEffect, useState } from 'react';

function fmtTokens(n) {
  const v = Number(n) || 0;
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace('.', ',')}k tokens`;
  return `${v.toLocaleString('pt-BR')} tokens`;
}

/** Tempo no rodapé: 3s (< 60) ou 1m 2s (≥ 60). Sem décimos. */
function fmtTempo(seg) {
  const total = Math.max(0, Math.round(Number(seg) || 0));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

/** Rodapé compacto: tempo · tokens. A marca aparece somente no header global. */
export default function RodapeMeta({ streaming = false, meta = null, inicioMs = null }) {
  const [agora, setAgora] = useState(() => Date.now());

  useEffect(() => {
    if (!streaming) return undefined;
    const id = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [streaming]);

  const segundosFim = meta?.segundos != null ? Math.round(meta.segundos) : null;
  const segundosLive = inicioMs
    ? Math.max(0, Math.floor((agora - inicioMs) / 1000))
    : null;
  const segundos = streaming ? segundosLive : segundosFim;
  const tokens = meta?.tokens || 0;

  const visivel = streaming || (segundosFim != null || tokens > 0);
  if (!visivel || segundos == null) return null;

  const tempoStr = fmtTempo(segundos);

  return (
    <div className={`cons-meta${streaming ? ' cons-meta--vivo' : ''}`} aria-live="polite">
      <span className="cons-meta__item">{tempoStr}</span>
      {!streaming && tokens > 0 && (
        <>
          <span className="cons-meta__sep">&middot;</span>
          <span className="cons-meta__item">{fmtTokens(tokens)}</span>
        </>
      )}
    </div>
  );
}
