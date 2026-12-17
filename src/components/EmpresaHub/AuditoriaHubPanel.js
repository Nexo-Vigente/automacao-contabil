'use client';

/**
 * Aba Auditoria do Hub — painel próprio (não reusa SN/LP/MEI de transmissão).
 * Só cards de docs/status; API em /api/fiscal/auditoria/*.
 */
import { useMemo, useState } from 'react';
import '@/app/fiscal-modulos.css';
import '@/app/apuracao/apuracao.css';
import PgdasAuditoriaCard from '@/components/Fiscal/PgdasAuditoriaCard';
import ApuracaoAuditoriaCard from '@/components/Fiscal/ApuracaoAuditoriaCard';
import MeiAuditoriaCard from '@/components/Mei/MeiAuditoriaCard';
import {
  useRegisterHubModuleStrip,
} from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripPillSelect, HubStripSep } from '@/components/EmpresaHub/HubStripControls';
import { useHubCompetencia } from '@/components/EmpresaHub/HubCompetenciaContext';
import { resolverPortalIss } from '@/lib/issPortalMunicipio';

const MESES = [
  { v: 1, l: 'Jan' }, { v: 2, l: 'Fev' }, { v: 3, l: 'Mar' }, { v: 4, l: 'Abr' },
  { v: 5, l: 'Mai' }, { v: 6, l: 'Jun' }, { v: 7, l: 'Jul' }, { v: 8, l: 'Ago' },
  { v: 9, l: 'Set' }, { v: 10, l: 'Out' }, { v: 11, l: 'Nov' }, { v: 12, l: 'Dez' },
];

/**
 * @param {object} props
 * @param {number|string} props.empresaId
 * @param {object} [props.cartao]
 * @param {function} [props.onIrConfiguracao]
 * @param {function} [props.onIrFaturamento]
 * @param {function} [props.onCarteiraRefresh]
 */
export default function AuditoriaHubPanel({
  empresaId,
  cartao = null,
  onIrConfiguracao = null,
  onIrFaturamento = null,
  onCarteiraRefresh = null,
}) {
  const hubComp = useHubCompetencia();
  const agora = new Date();
  const [ano, setAno] = useState(() => String(hubComp?.railAno || agora.getFullYear()));
  const [mes, setMes] = useState(() => String(hubComp?.mesAtivo || (agora.getMonth() + 1)));
  const [audToolbarHost, setAudToolbarHost] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const anos = useMemo(() => {
    const y = new Date().getFullYear();
    return [y, y - 1, y - 2, y - 3, y - 4];
  }, []);

  const regime = cartao?.regime_tributario || 'lucro_presumido';

  const stripTrailing = useMemo(() => {
    if (!empresaId) return null;
    return (
      <>
        <HubStripPillSelect label="Ano" id="aud-hub-ano" value={ano} onChange={(e) => setAno(e.target.value)}>
          {anos.map((y) => (
            <option key={y} value={String(y)}>{y}</option>
          ))}
        </HubStripPillSelect>
        <HubStripPillSelect label="Mês" id="aud-hub-mes" value={mes} onChange={(e) => setMes(e.target.value)}>
          {MESES.map((m) => (
            <option key={m.v} value={String(m.v)}>{m.l}</option>
          ))}
        </HubStripPillSelect>
        <HubStripSep />
        <div
          ref={setAudToolbarHost}
          className="eh-l3-trailing__aud-slot"
          aria-label="Ações da auditoria"
        />
      </>
    );
  }, [empresaId, ano, mes, anos]);

  useRegisterHubModuleStrip(!!empresaId, null, stripTrailing);

  const portalIss = resolverPortalIss({
    codigo_municipio_ibge: cartao?.codigo_municipio_ibge,
    municipio: cartao?.municipio,
    uf: cartao?.uf,
  });

  const refreshCarteira = () => {
    setRefreshKey((k) => k + 1);
    // Preferência: callback do Hub (invalida + recarrega bolinhas). Fallback: contexto direto.
    if (typeof onCarteiraRefresh === 'function') {
      onCarteiraRefresh();
    } else {
      hubComp?.recarregar?.();
    }
  };

  if (regime === 'mei') {
    return (
      <MeiAuditoriaCard
        empresaId={empresaId}
        ano={ano}
        mes={mes}
        refreshKey={refreshKey}
        toolbarHost={audToolbarHost}
        toolbarInHead
        onIrConfiguracao={onIrConfiguracao}
        onCarteiraRefresh={refreshCarteira}
      />
    );
  }

  if (regime === 'simples_nacional') {
    return (
      <PgdasAuditoriaCard
        empresaId={empresaId}
        ano={ano}
        mes={mes}
        refreshKey={refreshKey}
        toolbarHost={audToolbarHost}
        toolbarInHead
        onIrConfiguracao={onIrConfiguracao}
        onCarteiraRefresh={refreshCarteira}
      />
    );
  }

  return (
    <ApuracaoAuditoriaCard
      empresaId={empresaId}
      ano={ano}
      mes={mes}
      refreshKey={refreshKey}
      portalIss={portalIss}
      toolbarHost={audToolbarHost}
      toolbarInHead
      onIrConfiguracao={onIrConfiguracao}
      onCarteiraRefresh={refreshCarteira}
    />
  );
}
