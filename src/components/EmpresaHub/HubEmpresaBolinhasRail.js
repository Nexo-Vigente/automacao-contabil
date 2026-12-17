'use client';

import { MESES_CURTOS, MESES_NOMES } from '@/components/Fiscal/CarteiraRail';
import { useHubCompetencia } from './HubCompetenciaContext';
import '@/components/Fiscal/CarteiraRail.css';

const DOT_CLASSE = {
  ok: 'ctr-dot--ok',
  atual: 'ctr-dot--now',
  atraso: 'ctr-dot--late',
  futuro: '',
};

/**
 * Rail de bolinhas (12 meses) fixo no header ① — visível em qualquer aba do hub.
 */
export default function HubEmpresaBolinhasRail({ empresaId }) {
  const ctx = useHubCompetencia();

  if (!ctx?.temBolinhas) {
    return <div className="eh-emp__dots-rail eh-emp__dots-rail--empty" aria-hidden="true" />;
  }

  const { mesesStatus, railAno, mesAtivo } = ctx;

  function selecionarMes(mesNum) {
    if (!empresaId) return;
    ctx.selecionarCompetencia({ mes: mesNum, ano: railAno });
  }

  return (
    <div className="eh-emp__dots-rail">
      <div
        className="sn-hub-statusbar__timeline eh-hub-timeline"
        aria-label={`Entregas ${railAno}`}
      >
        {mesesStatus.map((st, idx) => {
          const mesNum = idx + 1;
          const ehRef = mesNum === mesAtivo;
          return (
            <button
              key={idx}
              type="button"
              className={`sn-hub-statusbar__col sn-hub-statusbar__col--click${ehRef ? ' sn-hub-statusbar__col--ref' : ''}`}
              title={`${MESES_CURTOS[idx]}/${railAno} — selecionar mês`}
              aria-label={`${MESES_NOMES[idx]} ${railAno}`}
              aria-pressed={ehRef}
              onClick={() => selecionarMes(mesNum)}
            >
              <span className={`sn-hub-statusbar__dot ctr-dot ${DOT_CLASSE[st] || ''}`} />
              <span className="sn-hub-statusbar__mes">{MESES_CURTOS[idx]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
