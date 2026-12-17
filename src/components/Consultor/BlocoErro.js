'use client';

import { useAuth } from '@/contexts/AuthContext';

function IconeAlerta() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function IconeRetry() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 4v6h-6" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  );
}

function IconeLogin() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <polyline points="10 17 15 12 10 7" />
      <line x1="15" y1="12" x2="3" y2="12" />
    </svg>
  );
}

export default function BlocoErro({ passo, onRetry }) {
  const { openLoginModal } = useAuth();
  const acao = passo?.acao;

  function handleAcao() {
    if (acao === 'login') openLoginModal();
    else if (acao === 'retry' && onRetry) onRetry();
  }

  const btnLabel = acao === 'login' ? 'Fazer login' : acao === 'retry' ? 'Tentar novamente' : null;
  const BtnIcon = acao === 'login' ? IconeLogin : IconeRetry;

  return (
    <div className="cons-doc cons-doc--erro" role="alert">
      <div className="cons-doc__icone cons-doc__icone--erro">
        <IconeAlerta />
      </div>
      <div className="cons-doc__corpo">
        <div className="cons-doc__titulo cons-doc__titulo--erro">{passo.titulo || 'Erro'}</div>
        <div className="cons-doc__meta">{passo.mensagem || 'Erro desconhecido.'}</div>
        {passo.dica && <div className="cons-doc__dica">{passo.dica}</div>}
      </div>
      {btnLabel && (
        <button type="button" className="cons-doc__btn cons-doc__btn--erro" onClick={handleAcao}>
          <BtnIcon />
          {btnLabel}
        </button>
      )}
    </div>
  );
}
