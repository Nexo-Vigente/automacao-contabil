'use client';

/**
 * Cartões livres flutuantes — persistem entre páginas (expandido ou minimizado).
 */
import {
  createContext, useContext, useState, useCallback, useEffect, useMemo, useRef,
} from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import contabilService from '@/services/contabilService';
import {
  clmLayoutPadrao, clmChipPadrao, lerLayoutSalvo, lerChipSalvo, limitarLayout, limitarChip,
} from '@/components/EmpresasQuadro/cartaoLivreLayout';
import CartaoLivreChip from '@/components/EmpresasQuadro/CartaoLivreChip';

const CartaoLivreModal = dynamic(
  () => import('@/components/EmpresasQuadro/CartaoLivreModal'),
  { ssr: false, loading: () => null }
);

const SESSAO_KEY = 'clm-sessao-abertos';

const CartaoLivreContext = createContext(null);

function lerSessao() {
  try {
    const raw = sessionStorage.getItem(SESSAO_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function gravarSessao(instancias) {
  try {
    const lista = Object.values(instancias).map((i) => ({
      id: i.cartao.id,
      minimizado: i.minimizado,
      titulo: i.cartao.titulo,
    }));
    sessionStorage.setItem(SESSAO_KEY, JSON.stringify(lista));
  } catch { /* quota */ }
}

export function CartaoLivreProvider({ children }) {
  const [instancias, setInstancias] = useState({});
  const [hidrato, setHidrato] = useState(false);
  const instanciasRef = useRef(instancias);
  const zCounterRef = useRef(9984);
  instanciasRef.current = instancias;

  const trazerParaFrente = useCallback((cartaoId) => {
    zCounterRef.current += 1;
    const z = zCounterRef.current;
    setInstancias((prev) => {
      const inst = prev[cartaoId];
      if (!inst) return prev;
      return { ...prev, [cartaoId]: { ...inst, zIndex: z } };
    });
  }, []);

  const allocZ = useCallback(() => {
    zCounterRef.current += 1;
    return zCounterRef.current;
  }, []);

  useEffect(() => {
    const ids = lerSessao();
    if (!ids.length) {
      setHidrato(true);
      return;
    }
    let cancelado = false;
    (async () => {
      const mapa = {};
      let idx = 0;
      for (const item of ids) {
        try {
          const cartao = await contabilService.getCartaoLivre(item.id);
          if (!cartao || cancelado) continue;
          const layout = limitarLayout(lerLayoutSalvo(item.id) || clmLayoutPadrao());
          const chip = limitarChip(lerChipSalvo(item.id) || clmChipPadrao(idx));
          mapa[item.id] = {
            cartao: { ...cartao, titulo: cartao.titulo || item.titulo },
            minimizado: !!item.minimizado,
            layout,
            chip,
            zIndex: 9985 + idx,
          };
          zCounterRef.current = Math.max(zCounterRef.current, 9985 + idx);
          idx += 1;
        } catch { /* cartão removido */ }
      }
      if (!cancelado) setInstancias(mapa);
      setHidrato(true);
    })();
    return () => { cancelado = true; };
  }, []);

  useEffect(() => {
    if (!hidrato) return;
    gravarSessao(instancias);
  }, [instancias, hidrato]);

  const abrirCartao = useCallback((cartao) => {
    if (!cartao?.id || cartao.empresa_id) return;
    const z = allocZ();
    setInstancias((prev) => {
      if (prev[cartao.id]) {
        return {
          ...prev,
          [cartao.id]: { ...prev[cartao.id], minimizado: false, zIndex: z },
        };
      }
      const layout = limitarLayout(lerLayoutSalvo(cartao.id) || clmLayoutPadrao());
      const chip = limitarChip(lerChipSalvo(cartao.id) || clmChipPadrao(Object.keys(prev).length));
      return {
        ...prev,
        [cartao.id]: { cartao, minimizado: false, layout, chip, zIndex: z },
      };
    });
  }, [allocZ]);

  const fecharCartao = useCallback((cartaoId) => {
    setInstancias((prev) => {
      const next = { ...prev };
      delete next[cartaoId];
      return next;
    });
  }, []);

  const minimizarCartao = useCallback((cartaoId) => {
    setInstancias((prev) => {
      const inst = prev[cartaoId];
      if (!inst) return prev;
      return { ...prev, [cartaoId]: { ...inst, minimizado: true } };
    });
  }, []);

  const expandirCartao = useCallback((cartaoId) => {
    zCounterRef.current += 1;
    const z = zCounterRef.current;
    setInstancias((prev) => {
      const inst = prev[cartaoId];
      if (!inst) return prev;
      return { ...prev, [cartaoId]: { ...inst, minimizado: false, zIndex: z } };
    });
  }, []);

  const atualizarCartao = useCallback((cartaoId, patch) => {
    setInstancias((prev) => {
      const inst = prev[cartaoId];
      if (!inst) return prev;
      return {
        ...prev,
        [cartaoId]: {
          ...inst,
          cartao: { ...inst.cartao, ...patch },
        },
      };
    });
  }, []);

  const setLayoutCartao = useCallback((cartaoId, layout) => {
    setInstancias((prev) => {
      const inst = prev[cartaoId];
      if (!inst) return prev;
      return { ...prev, [cartaoId]: { ...inst, layout } };
    });
  }, []);

  const setChipCartao = useCallback((cartaoId, chip) => {
    setInstancias((prev) => {
      const inst = prev[cartaoId];
      if (!inst) return prev;
      return { ...prev, [cartaoId]: { ...inst, chip } };
    });
  }, []);

  const value = useMemo(() => ({
    abrirCartao,
    fecharCartao,
    minimizarCartao,
    expandirCartao,
    atualizarCartao,
    instancias,
  }), [abrirCartao, fecharCartao, minimizarCartao, expandirCartao, atualizarCartao, instancias]);

  const lista = Object.values(instancias).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  const portal = typeof document !== 'undefined' && lista.length > 0
    ? createPortal(
      <div className="clm-host" aria-live="polite">
        {lista.map((inst) => (
          inst.minimizado ? (
            <CartaoLivreChip
              key={inst.cartao.id}
              cartao={inst.cartao}
              pos={inst.chip}
              zIndex={inst.zIndex || 9988}
              onFocar={() => trazerParaFrente(inst.cartao.id)}
              onExpandir={() => expandirCartao(inst.cartao.id)}
              onFechar={() => fecharCartao(inst.cartao.id)}
              onPosChange={(chip) => setChipCartao(inst.cartao.id, chip)}
            />
          ) : (
            <CartaoLivreModal
              key={inst.cartao.id}
              cartao={inst.cartao}
              layoutInicial={inst.layout}
              zIndex={inst.zIndex || 9985}
              semOverlay
              onFocar={() => trazerParaFrente(inst.cartao.id)}
              onMinimizar={() => minimizarCartao(inst.cartao.id)}
              onFechar={() => fecharCartao(inst.cartao.id)}
              onLayoutChange={(layout) => setLayoutCartao(inst.cartao.id, layout)}
              onAtualizado={(atualizado) => atualizarCartao(inst.cartao.id, atualizado)}
              onEtiquetasChange={(list) => atualizarCartao(inst.cartao.id, { etiquetas_manuais: list })}
            />
          )
        ))}
      </div>,
      document.body
    )
    : null;

  return (
    <CartaoLivreContext.Provider value={value}>
      {children}
      {portal}
    </CartaoLivreContext.Provider>
  );
}

export function useCartaoLivre() {
  const ctx = useContext(CartaoLivreContext);
  if (!ctx) {
    return {
      abrirCartao: () => {},
      fecharCartao: () => {},
      minimizarCartao: () => {},
      expandirCartao: () => {},
      atualizarCartao: () => {},
      instancias: {},
    };
  }
  return ctx;
}
