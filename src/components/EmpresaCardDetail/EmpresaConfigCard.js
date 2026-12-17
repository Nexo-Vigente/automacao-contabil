'use client';

/**
 * Card padrao para blocos da aba Configuracao (parcelamento, anexos SN, PGDAS).
 * Titulo a esquerda; acoes (botoes) sempre a direita.
 */
export default function EmpresaConfigCard({ title, hint, actions, children, className = '' }) {
  return (
    <section className={`empresa-config-card ${className}`.trim()}>
      <header className="empresa-config-card__head">
        <h2 className="empresa-config-card__title">{title}</h2>
        {actions ? <div className="empresa-config-card__actions">{actions}</div> : null}
      </header>
      {hint ? <p className="empresa-config-card__hint">{hint}</p> : null}
      <div className="empresa-config-card__body">{children}</div>
    </section>
  );
}
