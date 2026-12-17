'use client';

import { useState } from 'react';
import FiscalModulePage, { FiscalEmpresaSelect, FiscalEmBreve } from '@/components/Fiscal/FiscalModulePage';
import { useFiscalPage } from '@/hooks/useFiscalPage';
import '../fiscal-modulos.css';

export default function DctfWebPage() {
  const { empresas } = useFiscalPage();
  const [empresaId, setEmpresaId] = useState('');

  return (
    <FiscalModulePage
      title="DCTFWeb"
      subtitle="Transmitir declaração, consultar recibo/XML e gerar guias (Lucro Presumido/Real)."
      apiLabel="🔌 Serpro Integra Contador — DCTFWEB"
      fase="Fase 4"
      idSistema="DCTFWEB"
      idServico="TRANSDECLARACAO310 / CONSRECIBO32 / GERARGUIA31"
      metodo="Declarar / Consultar / Emitir"
      footerNote="Exige procuração e-CAC. Apuração tributária e envio via API."
    >
      <div className="fis-card">
        <FiscalEmpresaSelect empresas={empresas} value={empresaId} onChange={setEmpresaId} />
      </div>
      <FiscalEmBreve acao="Transmitir DCTFWeb" />
    </FiscalModulePage>
  );
}
