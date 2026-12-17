'use client';

import { useState } from 'react';
import FiscalModulePage, { FiscalEmpresaSelect, FiscalEmBreve } from '@/components/Fiscal/FiscalModulePage';
import { useFiscalPage } from '@/hooks/useFiscalPage';
import '../fiscal-modulos.css';

export default function DefisPage() {
  const { empresas } = useFiscalPage();
  const [empresaId, setEmpresaId] = useState('');

  return (
    <FiscalModulePage
      title="DEFIS"
      subtitle="Declaração de Informações Socioeconômicas e Fiscais (Simples — anual)."
      apiLabel="🔌 Serpro — DEFIS"
      fase="Fase 4"
      idSistema="DEFIS"
      idServico="TRANSDECLARACAO141 / CONSDECLARACAO142"
      metodo="Declarar / Consultar"
    >
      <div className="fis-card">
        <FiscalEmpresaSelect empresas={empresas} value={empresaId} onChange={setEmpresaId} />
      </div>
      <FiscalEmBreve acao="Transmitir DEFIS" />
    </FiscalModulePage>
  );
}
