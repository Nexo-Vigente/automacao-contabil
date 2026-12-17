'use client';

import '../ConfirmModal/ConfirmModal.css';
import './AlertModal.css';

/**
 * Modal de aviso — substitui window.alert.
 */
export default function AlertModal({
  open,
  title = 'Aviso',
  message,
  okLabel = 'OK',
  onClose,
}) {
  if (!open) return null;

  return (
    <div className="confirm-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="confirm-modal alert-modal"
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="alert-modal-title"
      >
        <h2 id="alert-modal-title" className="confirm-modal__title">
          {title}
        </h2>
        {message && <p className="confirm-modal__text">{message}</p>}
        <div className="confirm-modal__actions alert-modal__actions">
          <button
            type="button"
            onClick={onClose}
            className="confirm-modal__btn confirm-modal__btn--primary"
          >
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
