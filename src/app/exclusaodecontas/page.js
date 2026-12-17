'use client';

import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import contabilService from '@/services/contabilService';
import ConfirmExclusaoModal from '@/components/ConfirmExclusaoModal/ConfirmExclusaoModal';
import '../termos/termos.css';
import './exclusao.css';
import { linkWhatsapp, plataforma } from '@/lib/plataforma';

export default function ExclusaoPage() {
  const { isAuthenticated, logout } = useAuth();
  const [showModal, setShowModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);

  const handleConfirmarExclusao = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await contabilService.deleteAccount();
      logout();
      window.location.href = '/';
    } catch (err) {
      setError(err?.message || 'Erro ao excluir conta. Tente novamente.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="legal-page exclusao-page">
      <header className="legal-header">
        <h1 className="legal-title">Política de Exclusão de Conta</h1>
        <p className="legal-subtitle">{plataforma.razao} — Última atualização: setembro de 2026</p>
      </header>

      <div className="legal-content">
        <section>
          <h2>1. Como solicitar a exclusão da sua conta</h2>
          <p>
            Para excluir seu usuário de acesso, você pode usar o menu de contexto
            (clique com o botão direito em &quot;Entrar&quot; ou na área do usuário no header quando logado) e selecionar
            &quot;Excluir conta&quot;, ou enviar mensagem pelo <a href={linkWhatsapp('Olá! Preciso de suporte em automação contábil.')} target="_blank" rel="noopener noreferrer">WhatsApp</a> ou
            pela página <a href="/suporte">Suporte</a>.
          </p>
        </section>

        <section>
          <h2>2. O que a exclusão pela tela alcança</h2>
          <p>
            O botão desta página remove a conta de acesso vinculada ao usuário na base central. Ele não
            exclui automaticamente empresas, documentos fiscais, dados contábeis ou demais registros da
            carteira do escritório, que pertencem ao ambiente operacional do contratante e podem envolver
            outros usuários, obrigações legais e prazos próprios de retenção.
          </p>
        </section>

        <section>
          <h2>3. Prazo de processamento</h2>
          <p>
            Quando confirmada pelo próprio usuário na interface, a conta de acesso é removida imediatamente.
            Solicitações manuais são analisadas após confirmação da identidade e respondidas nos prazos
            aplicáveis da LGPD. Podemos pedir informações adicionais para evitar exclusão indevida.
          </p>
        </section>

        <section>
          <h2>4. Dados retidos por obrigação legal</h2>
          <p>
            Dados podem ser conservados quando necessários ao cumprimento de obrigação legal ou regulatória,
            exercício regular de direitos, segurança, prevenção a fraude ou execução do contrato. Quando a
            finalidade permitir, serão eliminados ou anonimizados.
          </p>
        </section>

        <section>
          <h2>5. Dúvidas frequentes</h2>
          <ul>
            <li><strong>Posso recuperar minha conta após a exclusão?</strong> Não. A exclusão é permanente e irreversível.</li>
            <li><strong>Posso criar uma nova conta com o mesmo e-mail?</strong> O novo acesso dependerá de autorização e vínculo com um escritório contratante.</li>
            <li><strong>Como peço a exclusão de dados da carteira?</strong> Solicite ao escritório responsável ou ao suporte. O pedido será avaliado conforme o papel de controlador ou operador e as obrigações de retenção.</li>
          </ul>
        </section>

        <section>
          <h2>6. Contato</h2>
          <p>
            Dúvidas sobre o processo de exclusão: <a href={linkWhatsapp('Olá! Preciso de suporte em automação contábil.')} target="_blank" rel="noopener noreferrer">WhatsApp</a> ou
            página <a href="/suporte">Suporte</a>.
          </p>
        </section>

        <section style={{ marginTop: 40 }}>
          {isAuthenticated() ? (
            <button
              type="button"
              onClick={() => { setError(null); setShowModal(true); }}
              className="exclusao-page__btn"
            >
              Excluir minha conta
            </button>
          ) : (
            <p className="exclusao-page__login-msg">
              Faça login para excluir sua conta.
            </p>
          )}
        </section>
      </div>

      {showModal && (
        <ConfirmExclusaoModal
          onConfirm={handleConfirmarExclusao}
          onCancel={() => !deleting && setShowModal(false)}
          loading={deleting}
          error={error}
        />
      )}
    </div>
  );
}
