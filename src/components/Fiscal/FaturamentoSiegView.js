'use client';

/**
 * conteúdo embutido do chip API SIEG.
 * Sub-modo (Lote | Esta empresa) vive no stripLeading do FaturamentoPanel
 * (depois do Logs, com `|`). Aqui só o body: pedido do lote ou unitário.
 * Ritmo .eh-l3-strip · body flush · zero gap (DESIGN §0.5).
 */
import SiegImportModal from '@/components/Fiscal/SiegImportModal';
import SiegLotePanel from '@/components/Fiscal/SiegLotePanel';
import { FaturamentoVoltarButton } from '@/components/Fiscal/FaturamentoSubviewControls';
import './FaturamentoSiegView.css';

export default function FaturamentoSiegView({
  aba = 'lote',
  empresaId,
  empresaNome,
  empresaNumero,
  empresaRegime,
  empresaAnexos,
  onVoltar,
  onImportado,
  onAbrirRevisao,
}) {
  return (
    <div className="fatsieg-view">
      <div className="fatsieg-chrome fatsieg-chrome--nav" role="banner">
        <div className="eh-l3-chips fatsieg-sub">
          <span className="fat-embed__titulo">API SIEG</span>
          <span className="fat-embed__meta">
            {aba === 'lote' ? 'Lote do escritório' : (empresaNome || 'Esta empresa')}
          </span>
          <span className="fatsieg-sub__spacer" />
          <FaturamentoVoltarButton onClick={onVoltar} />
        </div>
      </div>
      {aba === 'lote' ? (
        <SiegLotePanel onImportado={onImportado} />
      ) : (
        <div className="fatsieg-view__body">
          <SiegImportModal
            embedded
            empresaId={empresaId}
            empresaNome={empresaNome}
            empresaNumero={empresaNumero}
            empresaRegime={empresaRegime}
            empresaAnexos={empresaAnexos}
            onClose={onVoltar}
            onImportado={onImportado}
            onAbrirRevisao={onAbrirRevisao}
          />
        </div>
      )}
    </div>
  );
}
