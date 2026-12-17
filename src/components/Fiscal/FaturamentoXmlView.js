'use client';

/**
 * Importação XML/TXT/CSV embutida — mesmo padrão da API SIEG / API NFS-e:
 * chrome (nav) + fluxo (status / body / footer). Sem modal / sem dock.
 */
import { FaturamentoVoltarButton } from '@/components/Fiscal/FaturamentoSubviewControls';
import './FaturamentoXmlView.css';

export default function FaturamentoXmlView({
  titulo = 'Importação de XML',
  empresaMeta,
  resumo = [],
  onVoltar,
  children,
}) {
  return (
    <div className="fatxml-view">
      <div className="fatsieg-chrome fatsieg-chrome--nav" role="banner">
        <div className="eh-l3-chips fatsieg-sub">
          <span className="fatxml-view__icone" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path d="M7 3h7l4 4v14H7z" />
              <path d="M14 3v5h5M12 17v-6m-3 3 3 3 3-3" />
            </svg>
          </span>
          <span className="fatxml-view__titulo">{titulo}</span>
          {empresaMeta ? (
            <span className="fatxml-view__meta" title={empresaMeta}>{empresaMeta}</span>
          ) : null}
          {resumo.length ? (
            <span className="fatxml-view__resumo" aria-label="Resumo da importação">
              {resumo.map((item) => (
                <span className="fatxml-view__chip" key={item}>{item}</span>
              ))}
            </span>
          ) : null}
          <span className="fatsieg-sub__spacer" />
          <FaturamentoVoltarButton onClick={onVoltar} />
        </div>
      </div>

      <div className="fatxml-view__main">
        {children}
      </div>
    </div>
  );
}
