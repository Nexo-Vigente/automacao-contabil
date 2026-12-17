'use client';

/**
 * Notificações globais do Consultor IA — stream em background, toast e badge na sidebar.
 * Vive no layout (não desmonta ao trocar de página).
 */
import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import SerproFeedback, { criarFeedbackSerpro } from '@/components/Fiscal/SerproFeedback';
import '@/app/fiscal-modulos.css';

const ConsultorNotifyContext = createContext(null);

export function ConsultorNotifyProvider({ children }) {
  const [streaming, setStreaming] = useState(false);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState([]);
  const pathname = usePathname();
  const router = useRouter();
  /** Ref sempre atual — evita closure stale no fim do SSE */
  const foraDoConsultorRef = useRef(false);

  const limparUnread = useCallback(() => setUnread(0), []);

  useEffect(() => {
    foraDoConsultorRef.current = pathname !== '/consultor';
    if (pathname === '/consultor') limparUnread();
  }, [pathname, limparUnread]);

  /** Chamado ao terminar o stream — toast/badge só se usuário não está vendo o Consultor */
  const aoConcluirStream = useCallback(() => {
    setStreaming(false);
    if (!foraDoConsultorRef.current) return;
    setUnread((n) => n + 1);
    setToasts((prev) => [
      ...prev,
      criarFeedbackSerpro('Toque para ver a resposta.', {
        tipo: 'success',
        titulo: 'Consultor respondeu',
        autoCloseMs: 10000,
      }),
    ]);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const abrirConsultor = useCallback(() => {
    limparUnread();
    router.push('/consultor');
  }, [limparUnread, router]);

  const value = useMemo(() => ({
    streaming,
    setStreaming,
    unread,
    limparUnread,
    aoConcluirStream,
    /** @deprecated use aoConcluirStream */
    notificarResposta: aoConcluirStream,
  }), [streaming, unread, limparUnread, aoConcluirStream]);

  return (
    <ConsultorNotifyContext.Provider value={value}>
      {children}
      <SerproFeedback
        items={toasts}
        onDismiss={(id) => {
          dismissToast(id);
        }}
        onItemClick={() => abrirConsultor()}
      />
    </ConsultorNotifyContext.Provider>
  );
}

export function useConsultorNotify() {
  const ctx = useContext(ConsultorNotifyContext);
  if (!ctx) {
    return {
      streaming: false,
      setStreaming: () => {},
      unread: 0,
      limparUnread: () => {},
      aoConcluirStream: () => {},
      notificarResposta: () => {},
    };
  }
  return ctx;
}
