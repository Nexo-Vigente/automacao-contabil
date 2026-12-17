/**
 * 🗑️ MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE CONTA
 * Substitui window.confirm com modal customizado
 */

'use client';

import './ConfirmExclusaoModal.css';

export default function ConfirmExclusaoModal({ onConfirm, onCancel, loading, error }) {
  return (
    <div className="confirm-exclusao-overlay" onClick={onCancel}>
      <div className="confirm-exclusao-modal" onClick={(e) => e.stopPropagation()}>
        <h2 className="confirm-exclusao__title">Excluir conta</h2>
        {error && (
          <p className="confirm-exclusao__error">{error}</p>
        )}
        <p className="confirm-exclusao__text">
          Tem certeza que deseja excluir sua conta e todos os dados? Esta ação é irreversível.
        </p>
        <p className="confirm-exclusao__warning">
          Serão excluídos: perfil, empresas cadastradas, histórico de conversas com a IA e demais dados associados.
        </p>
        <div className="confirm-exclusao__actions">
          <button
            type="button"
            onClick={onCancel}
            className="confirm-exclusao__btn confirm-exclusao__btn--cancel"
            disabled={loading}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="confirm-exclusao__btn confirm-exclusao__btn--danger"
            disabled={loading}
          >
            {loading ? 'Excluindo...' : 'Excluir conta'}
          </button>
        </div>
      </div>
    </div>
  );
}
