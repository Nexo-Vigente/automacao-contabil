/**
 * 🔐 LOGIN MODAL
 * Modal limpo com botão oficial do Google
 */

'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import contabilService from '@/services/contabilService';
import { isQuotaExceededError, liberarEspacoLocalStorage } from '@/lib/localStorageEspaco';
import './LoginModal.css';

export default function LoginModal() {
  const { showLoginModal, closeLoginModal, login } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [precisaLiberarEspaco, setPrecisaLiberarEspaco] = useState(false);
  const [msgEspaco, setMsgEspaco] = useState('');
  const [googleInitialized, setGoogleInitialized] = useState(false);

  useEffect(() => {
    if (!showLoginModal) {
      setError('');
      setPrecisaLiberarEspaco(false);
      setMsgEspaco('');
    }
  }, [showLoginModal]);

  // 🔐 Carregar e inicializar Google Sign-In quando modal abre
  useEffect(() => {
    if (showLoginModal && typeof window !== 'undefined' && !googleInitialized) {
      // Verificar se já está carregado
      if (window.google && window.google.accounts) {
        setGoogleInitialized(true);
        initializeGoogleSignIn();
        return;
      }

      // Carregar Google Sign-In API
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        setGoogleInitialized(true);
        setTimeout(() => initializeGoogleSignIn(), 100);
      };
      script.onerror = () => {
        setError('Erro ao carregar autenticação Google');
      };
      document.head.appendChild(script);
    }
  }, [showLoginModal, googleInitialized]);

  // 🔐 Renderizar botão Google quando inicializado
  useEffect(() => {
    if (googleInitialized && showLoginModal) {
      setTimeout(() => {
        const buttonElement = document.getElementById('google-signin-button');
        if (buttonElement && window.google && window.google.accounts) {
          try {
            window.google.accounts.id.renderButton(buttonElement, {
              theme: 'outline',
              size: 'large',
              type: 'standard',
              text: 'continue_with',
              shape: 'rectangular',
              width: buttonElement.offsetWidth || 352,
            });
          } catch (error) {
          }
        }
      }, 200);
    }
  }, [googleInitialized, showLoginModal]);

  // 🔐 Inicializar Google Sign-In
  const initializeGoogleSignIn = () => {
    if (window.google && window.google.accounts) {
      try {
        const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
        if (!clientId) {
          throw new Error('Google Client ID não configurado');
        }

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: handleGoogleSignIn,
          auto_select: false,
          cancel_on_tap_outside: false,
        });
      } catch (error) {
        setError('Erro ao configurar autenticação Google');
      }
    } else {
      setError('Google Sign-In não disponível');
    }
  };

  const marcarErroEspaco = (err) => {
    setPrecisaLiberarEspaco(true);
    setError(
      err?.message
      || 'Armazenamento do navegador cheio. Libere espaço e entre de novo.',
    );
  };

  const handleLiberarEspaco = () => {
    const { removidas } = liberarEspacoLocalStorage({ forceAll: true });
    setMsgEspaco(
      removidas > 0
        ? `Espaço liberado (${removidas} itens). Entre novamente com o Google.`
        : 'Nada para limpar. Tente outra aba ou limpe os dados do site nas configurações do navegador.',
    );
    setPrecisaLiberarEspaco(false);
    setError('');
  };

  // 🔐 Processar login Google
  const handleGoogleSignIn = async (response) => {
    if (!response.credential) {
      setError('Credencial Google inválida');
      return;
    }

    setLoading(true);
    setError('');
    setMsgEspaco('');
    setPrecisaLiberarEspaco(false);

    try {
      const data = await contabilService.loginWithGoogle(response.credential);
      login(data.token, data.user);
    } catch (err) {
      if (err?.code === 'STORAGE_QUOTA' || isQuotaExceededError(err)) {
        marcarErroEspaco(err);
      } else {
        setError(err.message || 'Erro ao fazer login. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  if (!showLoginModal) return null;

  return (
    <div className="login-modal-overlay">
      <div className="login-modal">
        <button
          className="login-modal__close"
          onClick={closeLoginModal}
          aria-label="Fechar"
          disabled={loading}
        >
          ×
        </button>

        <h2 className="login-modal__title">Acesse sua conta</h2>

        <p className="login-modal__description">
          Entre para usar todos os recursos da plataforma
        </p>

        {error && (
          <div className="login-modal__error">
            {error}
          </div>
        )}

        {msgEspaco && (
          <div className="login-modal__ok">
            {msgEspaco}
          </div>
        )}

        {precisaLiberarEspaco && (
          <button
            type="button"
            className="login-modal__liberar"
            onClick={handleLiberarEspaco}
            disabled={loading}
          >
            Liberar espaço no navegador
          </button>
        )}

        {googleInitialized ? (
          <div id="google-signin-button" className="login-modal__google-container"></div>
        ) : (
          <div className="login-modal__loading">
            <div className="login-modal__spinner"></div>
            <span>Carregando autenticação...</span>
          </div>
        )}

        {loading && (
          <div className="login-modal__loading">
            <div className="login-modal__spinner"></div>
            <span>Processando login...</span>
          </div>
        )}

        <p className="login-modal__info">
          Ao continuar, você concorda com nossos{' '}
          <a href="/termos" target="_blank" rel="noopener noreferrer">Termos de Uso</a>
          {' '}e{' '}
          <a href="/privacidade" target="_blank" rel="noopener noreferrer">Política de Privacidade</a>
          . Dúvidas?{' '}
          <a href="/suporte" target="_blank" rel="noopener noreferrer">Suporte</a>
        </p>
      </div>
    </div>
  );
}
