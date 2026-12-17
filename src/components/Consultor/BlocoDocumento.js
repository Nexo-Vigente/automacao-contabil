'use client';

import { useState } from 'react';
import { getApiUrl } from '@/utils/apiUrl';

async function baixarDocumento(token, doc, setBaixando) {
  if (!token || !doc?.id) return;
  setBaixando(true);
  try {
    const resp = await fetch(getApiUrl(`/api/consultor/documentos/${doc.id}/download`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) throw new Error('Download falhou');
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename || 'documento';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch {
    window.alert('Nao foi possivel baixar o documento. Tente novamente.');
  } finally {
    setBaixando(false);
  }
}

function iconeMime(mime) {
  if (String(mime || '').includes('sheet')) {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="16" y2="17" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

export default function BlocoDocumento({ passo, authToken }) {
  const [baixando, setBaixando] = useState(false);
  const kb = Math.max(1, Math.round((passo.tamanhoBytes || 0) / 1024));

  return (
    <div className="cons-doc">
      <div className="cons-doc__icone">{iconeMime(passo.mime)}</div>
      <div className="cons-doc__corpo">
        <div className="cons-doc__titulo">{passo.titulo || 'Documento pronto'}</div>
        <div className="cons-doc__meta">
          {passo.filename || 'arquivo'} - {kb} KB
        </div>
      </div>
      <button
        type="button"
        className="cons-doc__btn"
        disabled={baixando || !authToken}
        onClick={() => baixarDocumento(authToken, passo, setBaixando)}
      >
        {baixando ? 'Baixando...' : 'Baixar'}
      </button>
    </div>
  );
}
