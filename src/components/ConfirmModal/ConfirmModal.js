'use client';

import './ConfirmModal.css';

/**
 * Modal de confirmação genérico — substitui window.confirm.
 */
export default function ConfirmModal({
  open,
  title,
  message,
  detail,
  children,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'primary',
  loading = false,
  showCancel = true,
  showConfirm = true,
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
        aria-labelledby="confirm-modal-title"
      >
        <h2 id="confirm-modal-title" className="confirm-modal__title">
          {title}
        </h2>
        {message && <p className="confirm-modal__text">{message}</p>}
        {detail && <p className="confirm-modal__detail">{detail}</p>}
        {children}
        <div className="confirm-modal__actions">
          {showCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="confirm-modal__btn confirm-modal__btn--cancel"
              disabled={loading}
            >
              {cancelLabel}
            </button>
          )}
          {showConfirm && (
            <button
              type="button"
              onClick={onConfirm}
              className={`confirm-modal__btn confirm-modal__btn--${variant}`}
              disabled={loading}
            >
              {loading ? 'Aguarde...' : confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
