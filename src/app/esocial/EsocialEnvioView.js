'use client';

import { useState } from 'react';
import { formatCpf } from '@/lib/esocialConstants';
import {
  FiscalToolbar,
  FiscalToolbarActions,
} from '@/components/Fiscal/FiscalToolbar';
import EsocialCalculoProlabore from './EsocialCalculoProlabore';
import EsocialPipelinePanel from './EsocialPipelinePanel';

/**
 * Tela de envio. O modo fica na faixa fixa do eSocial.
 * Esta faixa é só da tela: nome do sócio e voltar.
 */
export default function EsocialEnvioView({
  socio,
  competencia,
  modoOperacao = 'sandbox',
  onVoltar,
  onSocioUpdated,
  onTemRecibosSandboxChange,
}) {
  const [pipeRefresh, setPipeRefresh] = useState(0);

  if (!socio) return null;

  const nomeCurto = String(socio.nome || '').split(/\s+/).slice(0, 2).join(' ');

  return (
    <div className="eso-envio">
      <FiscalToolbar className="sn-view-toolbar">
        <span className="sn-view-toolbar__title">Enviar pró-labore</span>
        <span className="ui-badge" title={`${socio.nome} · CPF ${formatCpf(socio.cpf)}`}>
          {nomeCurto}
        </span>
        <FiscalToolbarActions>
          <button type="button" className="fis-btn fis-btn--ghost" onClick={onVoltar}>
            Voltar
          </button>
        </FiscalToolbarActions>
      </FiscalToolbar>

      <div className="sn-view-card eso-envio__corpo">
      <EsocialCalculoProlabore
        socio={socio}
        competencia={competencia}
        onCalculado={() => {
          onSocioUpdated?.(socio);
          setPipeRefresh((k) => k + 1);
        }}
      />

      <EsocialPipelinePanel
        key={pipeRefresh}
        socioId={socio.id}
        competencia={competencia}
        socioDraft={socio}
        onSocioUpdated={onSocioUpdated}
        modoEnvio
        modoOperacao={modoOperacao}
        onIrPainelMensal={onVoltar}
        onTemRecibosSandboxChange={onTemRecibosSandboxChange}
      />
      </div>
    </div>
  );
}
