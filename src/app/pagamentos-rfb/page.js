'use client';

import { useState } from 'react';
import FiscalModulePage, { FiscalEmpresaSelect, FiscalEmBreve } from '@/components/Fiscal/FiscalModulePage';
import { useFiscalPage } from '@/hooks/useFiscalPage';
import '../fiscal-modulos.css';

export default function PagamentosRfbPage() {
  const { empresas } = useFiscalPage();
  const [empresaId, setEmpresaId] = useState('');

  return (
    <FiscalModulePage
      title="Pagamentos RFB"
      subtitle="Consultar pagamentos e emitir comprovantes de arrecadação."
      apiLabel="🔌 Serpro — PAGTOWEB"
      fase="Fase 4"
      idSistema="PAGTOWEB"
      idServico="PAGAMENTOS71 / COMPARRECADACAO72"
      metodo="Consultar / Emitir"
    >
      <div className="fis-card">
        <FiscalEmpresaSelect empresas={empresas} value={empresaId} onChange={setEmpresaId} />
      </div>
      <FiscalEmBreve acao="Consultar pagamentos" />
    </FiscalModulePage>
  );
}
