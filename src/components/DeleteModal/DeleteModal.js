/**
 * 🗑️ MODAL DE EXCLUSÃO
 * Modal simples de confirmação para excluir empresa
 */

'use client';

import './DeleteModal.css';

export default function DeleteModal({ item, empresa, onConfirm, onCancel, loading }) {
  const data = item || empresa;
  if (!data) return null;

  const ehEmpresa = !!data.empresa_id;
  const nome = ehEmpresa ? (data.razao_social || data.nome_fantasia || 'Empresa') : (data.titulo || 'Cartão');

  return (
    <div className="delete-modal-overlay" onClick={onCancel}>
      <div className="delete-modal" onClick={(e) => e.stopPropagation()}>
        {/* Título */}
        <h2 className="delete-modal__title">{ehEmpresa ? 'Excluir Empresa' : 'Excluir Cartão'}</h2>

        {/* Mensagem */}
        <div className="delete-modal__message">
          <p className="delete-modal__text">
            Deseja realmente excluir {ehEmpresa ? 'esta empresa' : 'este cartão'}?
          </p>
          <p className="delete-modal__empresa">
            {nome}
          </p>
          <p className="delete-modal__warning">
            Esta ação não pode ser desfeita.
          </p>
        </div>

        {/* Botões */}
        <div className="delete-modal__actions">
          <button
            onClick={onCancel}
            className="delete-modal__btn delete-modal__btn--cancel"
            disabled={loading}
          >
            Cancelar
          </button>
          <button
            onClick={onConfirm}
            className="delete-modal__btn delete-modal__btn--confirm"
            disabled={loading}
          >
            {loading ? 'Excluindo...' : 'Excluir'}
          </button>
        </div>
      </div>
    </div>
  );
}
