'use client';

import { createContext, useContext, useMemo, useState } from 'react';

const ShellContext = createContext(null);

export function ShellProvider({ children }) {
  const [slot, setSlot] = useState(null);
  const [filtroSlot, setFiltroSlot] = useState(null);
  const value = useMemo(() => ({ slot, setSlot, filtroSlot, setFiltroSlot }), [slot, filtroSlot]);
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShellSlot() {
  return useContext(ShellContext)?.slot || null;
}

export function useShellFiltroSlot() {
  return useContext(ShellContext)?.filtroSlot || null;
}

export function useShellApi() {
  return useContext(ShellContext);
}
