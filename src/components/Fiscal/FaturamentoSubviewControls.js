'use client';

import { HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';

export function FaturamentoVoltarButton({ onClick, disabled = false }) {
  if (typeof onClick !== 'function') return null;
  return (
    <HubStripChipButton onClick={onClick} disabled={disabled}>
      ← Voltar ao faturamento
    </HubStripChipButton>
  );
}
