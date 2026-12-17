'use client';

import {
  createContext,
  useContext,
  useState,
  useRef,
  useMemo,
  useLayoutEffect,
  useEffect,
} from 'react';

/**
 * Contexto para o Empresa Hub montar as camadas do header fiscal:
 * ① bolinhas na linha da empresa · ③ faixa única (sub-abas + trailing).
 * Setters estáveis — evita loop infinito ao registrar JSX dos painéis.
 */
const HubFiscalChromeStateContext = createContext(null);
const HubFiscalChromeDispatchContext = createContext(null);

export function HubFiscalChromeProvider({ children }) {
  const [bolinhas, setBolinhas] = useState(null);
  const [subTabs, setSubTabs] = useState(null);
  const [stripLeading, setStripLeading] = useState(null);
  const [stripTrailing, setStripTrailing] = useState(null);

  const dispatchRef = useRef({ setBolinhas, setSubTabs, setStripLeading, setStripTrailing });
  dispatchRef.current.setBolinhas = setBolinhas;
  dispatchRef.current.setSubTabs = setSubTabs;
  dispatchRef.current.setStripLeading = setStripLeading;
  dispatchRef.current.setStripTrailing = setStripTrailing;

  // Dono atual dos slots. Ao trocar de painel, o que ENTRA reivindica a posse; a limpeza do
  // que SAI só apaga se ainda for o dono — senão apagaria o registro recém-feito pelo sucessor
  // (race no mesmo commit que fazia as sub-abas/competência sumirem — T6).
  const ownerRef = useRef(null);

  const dispatch = useMemo(
    () => {
      const clearAll = () => {
        dispatchRef.current.setBolinhas((prev) => (prev === null ? prev : null));
        dispatchRef.current.setSubTabs((prev) => (prev === null ? prev : null));
        dispatchRef.current.setStripLeading((prev) => (prev === null ? prev : null));
        dispatchRef.current.setStripTrailing((prev) => (prev === null ? prev : null));
      };
      return {
        setBolinhas: (node) => {
          dispatchRef.current.setBolinhas((prev) => (Object.is(prev, node) ? prev : node));
        },
        setSubTabs: (node) => {
          dispatchRef.current.setSubTabs((prev) => (Object.is(prev, node) ? prev : node));
        },
        setStripLeading: (node) => {
          dispatchRef.current.setStripLeading((prev) => (Object.is(prev, node) ? prev : node));
        },
        setStripTrailing: (node) => {
          dispatchRef.current.setStripTrailing((prev) => (Object.is(prev, node) ? prev : node));
        },
        /** Reivindica a posse dos slots (chamado por quem registra). */
        claim: (id) => {
          ownerRef.current = id;
        },
        /** Limpa só se `id` ainda for o dono — evita apagar o registro do sucessor. */
        releaseIfOwner: (id) => {
          if (ownerRef.current !== id) return;
          ownerRef.current = null;
          clearAll();
        },
        clearChrome: clearAll,
      };
    },
    [],
  );

  const state = useMemo(
    () => ({ bolinhas, subTabs, stripLeading, stripTrailing }),
    [bolinhas, subTabs, stripLeading, stripTrailing],
  );

  return (
    <HubFiscalChromeDispatchContext.Provider value={dispatch}>
      <HubFiscalChromeStateContext.Provider value={state}>
        {children}
      </HubFiscalChromeStateContext.Provider>
    </HubFiscalChromeDispatchContext.Provider>
  );
}

/** Lê slots renderizados no header do hub. */
export function useHubFiscalChromeState() {
  return useContext(HubFiscalChromeStateContext);
}

/** Setters estáveis — não mudam entre renders. */
export function useHubFiscalChromeDispatch() {
  return useContext(HubFiscalChromeDispatchContext);
}

/**
 * Registra bolinhas, sub-abas e trailing no header do hub (painéis fiscais embedded).
 * Cleanup só no desmonte — não reexecuta quando o conteúdo JSX atualiza.
 *
 * @param {boolean} enabled
 * @param {import('react').ReactNode} bolinhasNode
 * @param {import('react').ReactNode|null} subTabsNode
 * @param {import('react').ReactNode|null} [stripTrailingNode]
 */
export function useRegisterHubFiscalChrome(enabled, bolinhasNode, subTabsNode, stripTrailingNode = null) {
  const dispatch = useHubFiscalChromeDispatch();
  const idRef = useRef(null);
  if (idRef.current === null) idRef.current = Symbol('hubFiscalChrome');

  useLayoutEffect(() => {
    if (!enabled || !dispatch) return;
    dispatch.claim(idRef.current);
    dispatch.setBolinhas(bolinhasNode);
    dispatch.setSubTabs(subTabsNode);
    dispatch.setStripTrailing(stripTrailingNode);
    dispatch.setStripLeading(null);
  }, [enabled, dispatch, bolinhasNode, subTabsNode, stripTrailingNode]);

  useEffect(() => {
    if (!enabled || !dispatch) return undefined;
    const id = idRef.current;
    return () => dispatch.releaseIfOwner(id);
  }, [enabled, dispatch]);
}

/**
 * Registra faixa ③ genérica (Contabilidade, Faturamento, Caixa, Situação, e-Social…).
 *
 * @param {boolean} enabled
 * @param {import('react').ReactNode|null} stripLeadingNode — sub-abas ou chips à esquerda
 * @param {import('react').ReactNode|null} stripTrailingNode — Ano/Mês/sync à direita
 */
export function useRegisterHubModuleStrip(enabled, stripLeadingNode, stripTrailingNode = null) {
  const dispatch = useHubFiscalChromeDispatch();
  const idRef = useRef(null);
  if (idRef.current === null) idRef.current = Symbol('hubModuleStrip');

  useLayoutEffect(() => {
    if (!enabled || !dispatch) return;
    dispatch.claim(idRef.current);
    dispatch.setBolinhas(null);
    dispatch.setSubTabs(null);
    dispatch.setStripLeading(stripLeadingNode);
    dispatch.setStripTrailing(stripTrailingNode);
  }, [enabled, dispatch, stripLeadingNode, stripTrailingNode]);

  useEffect(() => {
    if (!enabled || !dispatch) return undefined;
    const id = idRef.current;
    return () => dispatch.releaseIfOwner(id);
  }, [enabled, dispatch]);
}

/** @deprecated Preferir useHubFiscalChromeState + useHubFiscalChromeDispatch */
export function useHubFiscalChrome() {
  const state = useHubFiscalChromeState();
  const dispatch = useHubFiscalChromeDispatch();
  if (!state || !dispatch) return null;
  return { ...state, ...dispatch };
}
