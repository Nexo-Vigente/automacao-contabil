'use client';

import '@/components/ConfirmModal/ConfirmModal.css';
import './PgdasConfirmarEnvioModal.css';

/**
 * Portão de validação antes de transmitir o PGDAS-D à Receita.
 * Mostra, num modal pequeno, os dados mais importantes que serão enviados
 * (período, atividade, receita, RBT12, FS12/Fator R, anexo) e o total de
 * imposto a pagar — para nunca transmitir com valor errado.
 */
function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatPct(v, digits = 2) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return `${(n * 100).toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

export default function PgdasConfirmarEnvioModal({
  open,
  empresa = {},
  periodoLabel = '—',
  tipoDeclaracao = 1,
  atividadeLabel = '',
  semAtividade = false,
  receitaInterno = 0,
  receitaExterno = 0,
  rbt12 = null,
  mostrarFs12 = false,
  fs12 = 0,
  memoria = null,
  tributos = { linhas: [], total: 0 },
  enviando = false,
  onConfirmar,
  onCancelar,
}) {
  if (!open) return null;

  const totalReceita = Number(receitaInterno) + Number(receitaExterno);
  const linhasComValor = (tributos?.linhas || []).filter((l) => Number(l.valor) > 0);
  const total = Number(tributos?.total) || 0;

  return (
    <div className="confirm-modal-overlay" onClick={onCancelar} role="presentation">
      <div
        className="confirm-modal pgdas-envio"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pgdas-envio-title"
      >
        <h2 id="pgdas-envio-title" className="confirm-modal__title">
          Conferir antes de transmitir
        </h2>
        <p className="pgdas-envio__empresa">
          {empresa.razaoSocial || 'Empresa'}
          {empresa.cnpj ? ` · ${empresa.cnpj}` : ''}
        </p>

        <div className="pgdas-envio__grid">
          <div className="pgdas-envio__row">
            <span>Período</span>
            <strong>{periodoLabel}</strong>
          </div>
          <div className="pgdas-envio__row">
            <span>Tipo</span>
            <strong>{Number(tipoDeclaracao) === 2 ? 'Retificadora' : 'Original'}</strong>
          </div>

          {semAtividade ? (
            <div className="pgdas-envio__row">
              <span>Movimento</span>
              <strong>Sem movimento</strong>
            </div>
          ) : (
            <>
              {atividadeLabel && (
                <div className="pgdas-envio__row pgdas-envio__row--block">
                  <span>Atividade</span>
                  <strong className="pgdas-envio__atividade">{atividadeLabel}</strong>
                </div>
              )}
              <div className="pgdas-envio__row">
                <span>Receita do mês (RPA)</span>
                <strong>{formatMoeda(totalReceita)}</strong>
              </div>
              {Number(receitaExterno) > 0 && (
                <div className="pgdas-envio__row pgdas-envio__row--sub">
                  <span>Interno / Externo</span>
                  <strong>
                    {formatMoeda(receitaInterno)} / {formatMoeda(receitaExterno)}
                  </strong>
                </div>
              )}
              {rbt12 != null && (
                <div className="pgdas-envio__row">
                  <span>RBT12 (12 meses)</span>
                  <strong>{formatMoeda(rbt12)}</strong>
                </div>
              )}
              {memoria?.temFatorR && memoria?.fatorR != null && (
                <div className="pgdas-envio__row">
                  <span>Fator R</span>
                  <strong>
                    {formatPct(memoria.fatorR, 1)} · Anexo {memoria.anexoEfetivo}
                  </strong>
                </div>
              )}
              {memoria?.anexoEfetivo && (
                <div className="pgdas-envio__row">
                  <span>Enquadramento</span>
                  <strong>
                    Anexo {memoria.anexoEfetivo}
                    {memoria.faixa ? ` · ${memoria.faixa}ª faixa` : ''}
                  </strong>
                </div>
              )}
              {memoria?.aliquotaEfetiva != null && (
                <div className="pgdas-envio__row">
                  <span>Alíquota efetiva</span>
                  <strong>{formatPct(memoria.aliquotaEfetiva)}</strong>
                </div>
              )}
            </>
          )}
          {mostrarFs12 && (
            <div className="pgdas-envio__row">
              <span>FS12 (folha 12 meses)</span>
              <strong>{formatMoeda(fs12)}</strong>
            </div>
          )}
        </div>

        {!semAtividade && (
          <div className="pgdas-envio__tributos">
            {linhasComValor.length > 0 ? (
              <ul className="pgdas-envio__trib-list">
                {linhasComValor.map((l) => (
                  <li key={l.codigo}>
                    <span>{l.nome}</span>
                    <span>{formatMoeda(l.valor)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pgdas-envio__semtributo">Nenhum tributo devido neste período.</p>
            )}
            <div className="pgdas-envio__total">
              <span>Total do DAS</span>
              <strong>{formatMoeda(total)}</strong>
            </div>
          </div>
        )}

        <p className="pgdas-envio__aviso">
          Ao confirmar, a {Number(tipoDeclaracao) === 2 ? 'retificadora' : 'declaração'} é{' '}
          <strong>transmitida à Receita Federal</strong>. Confira os valores acima.
        </p>

        <div className="confirm-modal__actions">
          <button
            type="button"
            onClick={onCancelar}
            className="confirm-modal__btn confirm-modal__btn--cancel"
            disabled={enviando}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirmar}
            className="confirm-modal__btn confirm-modal__btn--primary"
            disabled={enviando}
          >
            {enviando ? 'Transmitindo…' : 'Confirmar e transmitir'}
          </button>
        </div>
      </div>
    </div>
  );
}
