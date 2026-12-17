'use client';

import '@/components/ConfirmModal/ConfirmModal.css';

/**
 * Modal de confirmação de transmissão fiscal — mostra o DOCUMENTO que vai ser
 * enviado (empresa, competência, itens/valores, total) para o contador VALIDAR
 * antes de confirmar. Genérico: MIT, DCTFWeb, DASN etc. (o DAS usa o seu próprio,
 * PgdasConfirmarEnvioModal). É só UI — não muda payload nem faz chamada.
 */
function formatMoeda(v) {
  const n = Number(v);
  if (v == null || Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function ConfirmarTransmissaoModal({
  open,
  title,
  empresa = '',
  competencia = '',
  itens = [], // [{ label, valor, codigo? }]
  total = null,
  obs = '',
  confirmLabel = 'Transmitir',
  loading = false,
  onConfirm,
  onCancel,
}) {
  if (!open) return null;

  return (
    <div className="confirm-modal-overlay" onClick={onCancel} role="presentation">
      <div
        className="confirm-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-transmissao-title"
      >
        <h2 id="confirm-transmissao-title" className="confirm-modal__title">
          {title}
        </h2>

        <div className="confirm-modal__text" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span><strong>Empresa:</strong> {empresa || '—'}</span>
          <span><strong>Competência:</strong> {competencia || '—'}</span>
        </div>

        {Array.isArray(itens) && itens.length > 0 && (
          <div
            style={{
              margin: '10px 0',
              border: '1px solid var(--border, #d8dee8)',
              borderRadius: 8,
              overflow: 'hidden',
            }}
          >
            {itens.map((it, i) => (
              <div
                key={`${it.label}-${it.codigo || i}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '7px 12px',
                  borderTop: i === 0 ? 'none' : '1px solid var(--border, #eef1f5)',
                  fontSize: 14,
                }}
              >
                <span>
                  {it.label}
                  {it.codigo ? <span style={{ opacity: 0.6 }}> · cód. {it.codigo}</span> : null}
                </span>
                <strong>{formatMoeda(it.valor)}</strong>
              </div>
            ))}
          </div>
        )}

        {total != null && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 12,
              padding: '8px 12px',
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            <span>Total a transmitir</span>
            <span>{formatMoeda(total)}</span>
          </div>
        )}

        {(!itens || itens.length === 0) && (
          <p className="confirm-modal__detail">
            {obs || 'Confira os dados acima antes de enviar — a transmissão é definitiva.'}
          </p>
        )}
        {itens && itens.length > 0 && obs && (
          <p className="confirm-modal__detail">{obs}</p>
        )}

        <div className="confirm-modal__actions">
          <button
            type="button"
            onClick={onCancel}
            className="confirm-modal__btn confirm-modal__btn--cancel"
            disabled={loading}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="confirm-modal__btn confirm-modal__btn--primary"
            disabled={loading}
          >
            {loading ? 'Enviando…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
