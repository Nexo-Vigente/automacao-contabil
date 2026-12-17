'use client';

import {
  FiscalToolbar,
  FiscalToolbarActions,
} from '@/components/Fiscal/FiscalToolbar';

/** Resumo e ações da folha (12 meses) — barra compacta no passo Folha. */
export default function PgdasFolhaFooter({
  salva, salvando, bloqueado, folhaCompleta, editando,
  onSalvar, onEditar, onAvancar,
}) {
  return (
    <FiscalToolbar className="sn-ecac-folha__toolbar" aria-label="Resumo e ações da folha">
      <div className="sn-folha-footer__resumo">
        <span
          className={`sn-folha-footer__status${salva ? ' sn-folha-footer__status--salva' : ''}`}
          role="status"
        >
          {salvando ? 'Salvando folha…' : salva ? 'Folha salva' : 'Folha não salva'}
        </span>
      </div>
      <FiscalToolbarActions>
        {editando ? (
          <button
            type="button"
            className="fis-btn fis-btn--ghost sn-folha-footer__botao"
            onClick={onSalvar}
            disabled={salvando || !folhaCompleta || bloqueado}
          >
            {salvando ? 'Salvando…' : 'Salvar folha'}
          </button>
        ) : (
          <button
            type="button"
            className="fis-btn fis-btn--ghost sn-folha-footer__botao"
            onClick={onEditar}
            disabled={bloqueado}
          >
            Editar
          </button>
        )}
        <button
          type="button"
          className="fis-btn fis-btn--primary sn-folha-footer__botao"
          onClick={onAvancar}
          disabled={bloqueado || salvando || !salva || !folhaCompleta}
          title={!salva ? 'Salve a folha antes de continuar' : undefined}
        >
          Próximo
        </button>
      </FiscalToolbarActions>
    </FiscalToolbar>
  );
}
