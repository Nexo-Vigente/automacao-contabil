'use client';

import { REGIME_LABEL, getDiaDisplay, parseDiaPrazo, regimeBadgeClass, ordenarRegimes } from './agendaUtils';

/**
 * @param {'declaracoes'|'todos'} modo
 * @param {string} [emptyMessage]
 */
export default function AgendaObrigacoesTable({
  rows = [],
  modo = 'declaracoes',
  scrollClassName = '',
  wrapClassName = '',
  highlightDay = null,
  emptyMessage = 'Nenhuma obrigação cadastrada para este mês.',
}) {
  const ehDeclaracoes = modo === 'declaracoes';
  const colSpan = ehDeclaracoes ? 6 : 10;
  const showAll = wrapClassName.includes('show-all');

  const rowClass = (row) => {
    if (highlightDay == null) return '';
    return parseDiaPrazo(row) === highlightDay ? 'agenda-tabela__row--proximo' : '';
  };

  const tableEl = (
    <table className={`agenda-tabela ${ehDeclaracoes ? 'agenda-tabela--declaracoes' : ''}`}>
          {ehDeclaracoes && (
            <colgroup>
              <col className="agenda-col-prazo" />
              <col className="agenda-col-inter" />
              <col className="agenda-col-desc" />
              <col className="agenda-col-reg" />
              <col className="agenda-col-per" />
              <col className="agenda-col-fund" />
            </colgroup>
          )}
          <thead>
            <tr>
              <th className="agenda-tabela__th-dia">{ehDeclaracoes ? 'Prazo' : 'Dia venc.'}</th>
              {!ehDeclaracoes && <th className="agenda-tabela__th-num">Cód. Receita</th>}
              <th>{ehDeclaracoes ? 'Interessado' : 'Grupo de Tributo'}</th>
              <th>Descrição</th>
              {ehDeclaracoes && <th className="agenda-tabela__th-regimes">Regimes</th>}
              <th>{ehDeclaracoes ? 'Período de Referência' : 'Período de Apuração'}</th>
              {!ehDeclaracoes && (
                <>
                  <th>Periodicidade</th>
                  <th>Doc. Arrecadação</th>
                  <th>Categoria Declaração</th>
                  <th>Origem Escrituração</th>
                </>
              )}
              <th>Fundamentação legal</th>
            </tr>
          </thead>
          <tbody>
            {!rows.length ? (
              <tr>
                <td colSpan={colSpan} className="agenda-tabela__vazio">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className={rowClass(row)}>
                  <td className="agenda-tabela__cell-dia">{getDiaDisplay(row)}</td>
                  {!ehDeclaracoes && (
                    <td className="agenda-tabela__cell-num">{row.codigo_receita || '—'}</td>
                  )}
                  <td className="agenda-tabela__cell">{row.grupo_tributo || '—'}</td>
                  <td className="agenda-tabela__cell-desc" title={row.descricao || undefined}>
                    {row.descricao || '—'}
                  </td>
                  {ehDeclaracoes && (
                    <td className="agenda-tabela__cell-regimes">
                      {Array.isArray(row.regimes) && row.regimes.length > 0
                        ? ordenarRegimes(row.regimes).map((r) => (
                            <span
                              key={r}
                              className={`agenda-tabela__badge-regime ${regimeBadgeClass(r)}`.trim()}
                            >
                              {REGIME_LABEL[r] || r}
                            </span>
                          ))
                        : '—'}
                    </td>
                  )}
                  <td className="agenda-tabela__cell">{row.periodo_apuracao || '—'}</td>
                  {!ehDeclaracoes && (
                    <>
                      <td className="agenda-tabela__cell">{row.periodicidade || '—'}</td>
                      <td className="agenda-tabela__cell">{row.documento_arrecadacao || '—'}</td>
                      <td className="agenda-tabela__cell">{row.categoria_declaracao || '—'}</td>
                      <td className="agenda-tabela__cell">{row.origem_escrituracao || '—'}</td>
                    </>
                  )}
                  <td className="agenda-tabela__cell-fund">
                    {row.fundamentacao_legal_url ? (
                      <a
                        href={row.fundamentacao_legal_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="agenda-tabela__link-fund"
                      >
                        {row.fundamentacao_legal || row.fundamentacao_legal_url}
                      </a>
                    ) : (
                      row.fundamentacao_legal || '—'
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
  );

  if (showAll) {
    return (
      <div className={`agenda-tabela-wrap ${wrapClassName}`.trim()}>
        {tableEl}
      </div>
    );
  }

  return (
    <div className={`agenda-tabela-wrap ${wrapClassName}`.trim()}>
      <div className={`agenda-tabela-scroll ${scrollClassName}`.trim()}>
        {tableEl}
      </div>
    </div>
  );
}
