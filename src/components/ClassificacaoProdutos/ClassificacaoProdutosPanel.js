'use client';

import { useCallback, useEffect, useState } from 'react';
import ClassificarUpload from './ClassificarUpload';
import ClassificarReview from './ClassificarReview';
import { classifFetch } from './classifApi';
import './Classificar.css';

function storageKey(empresaId) {
  return `ci_classif_lote_${empresaId}`;
}

/**
 * Aba do hub — Classificação de Produtos.
 * Várias planilhas por empresa: lista no header, excluir, nomear na 1ª gravação.
 */
export default function ClassificacaoProdutosPanel({ empresaIdFixo, cartao, embedded }) {
  const empresaId = Number(empresaIdFixo || cartao?.empresa_id || 0) || 0;
  const [loteId, setLoteId] = useState(null);
  const [lotes, setLotes] = useState([]);
  const [carregandoLote, setCarregandoLote] = useState(Boolean(empresaId));

  const carregarLotes = useCallback(async () => {
    if (!empresaId) {
      setLotes([]);
      return [];
    }
    const res = await classifFetch(`/lotes?empresa_id=${empresaId}&limit=50`, {
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    setLotes(rows);
    return rows;
  }, [empresaId]);

  useEffect(() => {
    if (!empresaId) {
      setLoteId(null);
      setLotes([]);
      setCarregandoLote(false);
      return undefined;
    }
    let cancelado = false;
    setCarregandoLote(true);
    (async () => {
      try {
        const rows = await carregarLotes();
        if (cancelado) return;
        let preferido = null;
        try {
          const cached = Number(localStorage.getItem(storageKey(empresaId)) || 0);
          if (cached) preferido = rows.find((r) => r.id === cached) || null;
        } catch (_) { /* ignore */ }
        const abrir = preferido || rows[0] || null;
        if (abrir?.id) {
          setLoteId(abrir.id);
          try {
            localStorage.setItem(storageKey(empresaId), String(abrir.id));
          } catch (__) { /* ignore */ }
        } else {
          setLoteId(null);
        }
      } catch (_) {
        if (!cancelado) setLoteId(null);
      } finally {
        if (!cancelado) setCarregandoLote(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [empresaId, carregarLotes]);

  function abrirLote(id) {
    const n = Number(id);
    if (!n) return;
    setLoteId(n);
    try {
      localStorage.setItem(storageKey(empresaId), String(n));
    } catch (_) { /* ignore */ }
  }

  function irParaUpload() {
    setLoteId(null);
  }

  async function aposUpload(id) {
    await carregarLotes().catch(() => {});
    abrirLote(id);
  }

  async function aoExcluirLote(lote) {
    const rows = await carregarLotes().catch(() => []);
    if (loteId === lote.id) {
      if (rows[0]?.id) abrirLote(rows[0].id);
      else {
        setLoteId(null);
        try {
          localStorage.removeItem(storageKey(empresaId));
        } catch (_) { /* ignore */ }
      }
    }
  }

  const loteAtual = lotes.find((l) => l.id === loteId) || null;

  return (
    <div className={`cp-wrap${embedded ? ' cp-wrap--embedded' : ''}`}>
      {!empresaId ? (
        <p className="classificar__error">Selecione uma empresa no hub.</p>
      ) : carregandoLote ? (
        <p className="classificar__meta" style={{ padding: '1.5rem' }}>
          Abrindo planilha salva…
        </p>
      ) : loteId ? (
        <ClassificarReview
          key={loteId}
          loteId={loteId}
          lotes={lotes}
          onVoltar={irParaUpload}
          onTrocarLote={(l) => abrirLote(l.id)}
          onLoteExcluido={aoExcluirLote}
          onLotesMudaram={() => carregarLotes().catch(() => {})}
        />
      ) : (
        <ClassificarUpload
          empresaId={empresaId}
          loteAnterior={loteAtual || lotes[0] || null}
          onContinuarLote={() => {
            const l = loteAtual || lotes[0];
            if (l?.id) abrirLote(l.id);
          }}
          onLoteCriado={(id) => aposUpload(id)}
        />
      )}
    </div>
  );
}
