'use client';

import { useState } from 'react';
import FiscalModulePage, { FiscalEmpresaSelect, FiscalEmBreve } from '@/components/Fiscal/FiscalModulePage';
import { useFiscalPage } from '@/hooks/useFiscalPage';
import '../fiscal-modulos.css';

export default function ProcuracoesEcacPage() {
  const { empresas } = useFiscalPage();
  const [empresaId, setEmpresaId] = useState('');

  return (
    <FiscalModulePage
      title="Procurações e-CAC"
      subtitle="Validar se o contribuinte concedeu procuração eletrônica para o contratante Serpro."
      apiLabel="🔌 Serpro — PROCURACOES"
      fase="Próximo passo recomendado"
      idSistema="PROCURACOES"
      idServico="OBTERPROCURACAO41"
      metodo="Consultar"
      footerNote="Sem procuração, todas as consultas Serpro do cliente falham."
    >
      <div className="fis-card">
        <FiscalEmpresaSelect empresas={empresas} value={empresaId} onChange={setEmpresaId} />
      </div>
      <FiscalEmBreve acao="Validar procuração" />
    </FiscalModulePage>
  );
}
