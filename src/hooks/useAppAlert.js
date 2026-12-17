'use client';

import { useCallback, useState } from 'react';
import AlertModal from '@/components/AlertModal/AlertModal';

/** Substitui window.alert com modal do sistema. */
export function useAppAlert() {
  const [alert, setAlert] = useState(null);

  const showAlert = useCallback((message, title = 'Aviso') => {
    setAlert({
      title,
      message: String(message || 'Erro desconhecido.'),
    });
  }, []);

  const closeAlert = useCallback(() => setAlert(null), []);

  const AlertDialog = (
    <AlertModal
      open={!!alert}
      title={alert?.title}
      message={alert?.message}
      onClose={closeAlert}
    />
  );

  return { showAlert, AlertDialog };
}
