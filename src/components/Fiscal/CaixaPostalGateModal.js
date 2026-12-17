'use client';

import './CaixaPostalHub.css';

export default function CaixaPostalGateModal({
  aberto,
  totalNaoLidas = 0,
  mensagens = [],
  razaoSocial = '',
  onAbrirCaixaPostal,
}) {
  if (!aberto || totalNaoLidas <= 0) return null;

  const lista = mensagens.length
    ? mensagens
    : Array.from({ length: Math.min(totalNaoLidas, 3) }, (_, i) => ({
        isn: `pend-${i}`,
        assunto: 'Mensagem não lida na Caixa Postal RFB',
      }));

  return (
    <div className="caixa-gate-overlay" role="dialog" aria-modal="true" aria-labelledby="caixa-gate-title">
      <div className="caixa-gate-modal" onClick={(e) => e.stopPropagation()}>
        <div className="caixa-gate-modal__icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
            <polyline points="22,6 12,13 2,6" />
          </svg>
        </div>
        <h2 id="caixa-gate-title">Caixa Postal RFB — leitura obrigatória</h2>
        <p>
          {razaoSocial ? `${razaoSocial} tem ` : 'Esta empresa tem '}
          <strong>{totalNaoLidas} mensagem{totalNaoLidas !== 1 ? 'ns' : ''} não lida{totalNaoLidas !== 1 ? 's' : ''}</strong>
          {' '}na Receita Federal. Como no e-CAC, você precisa abrir e confirmar a leitura de cada uma antes de continuar.
        </p>
        <ul className="caixa-gate-lista">
          {lista.map((m) => (
            <li key={m.isn}>{m.assunto || 'Mensagem sem assunto'}</li>
          ))}
        </ul>
        <button type="button" className="caixa-gate-modal__btn" onClick={onAbrirCaixaPostal}>
          Abrir Caixa Postal e ler mensagens
        </button>
      </div>
    </div>
  );
}
