'use client';

import './config-escritorio.css';

/**
 * Card quando o módulo telegram não está no plano do escritório.
 * Texto para o contador — sem comandos npm nem paths de doc interna.
 */
export default function TelegramIndisponivelCard() {
  return (
    <section className="cfg-card cfg-card--muted" aria-labelledby="cfg-telegram-off-title">
      <header className="cfg-card__head">
        <h2 id="cfg-telegram-off-title" className="cfg-card__title">
          Robô de obrigações (Telegram)
        </h2>
        <p className="cfg-card__sub">
          Não incluso neste plano.
        </p>
      </header>
      <div className="cfg-card__body">
        <p className="cfg-serpro-meta">
          O robô envia lembretes de obrigações da carteira pelo Telegram.
          Se quiser ativar, fale com o suporte da plataforma.
        </p>
      </div>
    </section>
  );
}
