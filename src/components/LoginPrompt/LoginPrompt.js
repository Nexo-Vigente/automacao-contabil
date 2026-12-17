'use client';

import { useAuth } from '@/contexts/AuthContext';
import './LoginPrompt.css';

export default function LoginPrompt() {
  const { openLoginModal } = useAuth();

  return (
    <div className="login-prompt">
      <p className="login-prompt__texto">Faça login para acessar o conteúdo.</p>
      <button type="button" className="login-prompt__btn" onClick={openLoginModal}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
          <polyline points="10 17 15 12 10 7"/>
          <line x1="15" y1="12" x2="3" y2="12"/>
        </svg>
        Entrar
      </button>
    </div>
  );
}
