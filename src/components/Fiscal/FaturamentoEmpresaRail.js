'use client';

import CarteiraRail, {
  RailCollapseWrap,
  competenciaReferencia,
  labelCompetencia,
} from '@/components/Fiscal/CarteiraRail';
import './CarteiraRail.css';

export default function FaturamentoEmpresaRail({ selectedId = '', onSelect, refreshKey = 0 }) {
  const ref = competenciaReferencia();

  function handleSelect(row) {
    onSelect?.(String(row.empresaId), row);
  }

  return (
    <RailCollapseWrap>
    <aside className="ctr-rail fat-rail" aria-label="Empresas — faturamento">
      <div className="ctr-rail__chrome">
        <div className="ctr-rail__head">
          <div>
            <p className="ctr-rail__titulo">Empresas</p>
            <p className="ctr-rail__competencia">Competência {labelCompetencia(ref)}</p>
          </div>
        </div>
      </div>

      <div className="fat-rail__scroll fat-scroll-y">
        <div className="fat-rail__grupo">
          <h3 className="fat-rail__grupo-titulo">Simples Nacional</h3>
          <CarteiraRail
            embedded
            regime="sn"
            selectedId={selectedId}
            onSelect={handleSelect}
            refreshKey={refreshKey}
          />
        </div>

        <div className="fat-rail__grupo">
          <h3 className="fat-rail__grupo-titulo">Lucro Presumido</h3>
          <CarteiraRail
            embedded
            regime="lp"
            selectedId={selectedId}
            onSelect={handleSelect}
            refreshKey={refreshKey}
          />
        </div>
      </div>

      <div className="ctr-legenda ctr-legenda--compact">
        <span><span className="ctr-dot ctr-dot--ok" /> entregue</span>
        <span><span className="ctr-dot ctr-dot--now" /> competência</span>
        <span><span className="ctr-dot ctr-dot--late" /> atraso</span>
      </div>
    </aside>
    </RailCollapseWrap>
  );
}
