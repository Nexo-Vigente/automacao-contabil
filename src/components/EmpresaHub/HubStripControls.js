'use client';

/**
 * Controles compactos da faixa ③ do Empresa Hub (layout V4).
 * Pílulas Ano/Mês, separador e chips — tokens semânticos via EmpresaHub.css.
 */

/** Separador visual entre chips e filtros na faixa ③. */
export function HubStripSep() {
  return <span className="eh-l3-sep" aria-hidden>|</span>;
}

/**
 * Select compacto em formato pílula (Ano / Mês).
 * @param {object} props
 * @param {string} props.label
 * @param {string} props.id
 * @param {string|number} props.value
 * @param {(e: import('react').ChangeEvent<HTMLSelectElement>) => void} props.onChange
 * @param {import('react').ReactNode} props.children — <option>…
 */
export function HubStripPillSelect({ label, id, value, onChange, children, className = '' }) {
  return (
    <label className={`eh-pill-field ${className}`.trim()} htmlFor={id}>
      <span className="eh-pill-field__lbl">{label}</span>
      <select id={id} className="eh-pill-field__select" value={value} onChange={onChange}>
        {children}
      </select>
    </label>
  );
}

/**
 * Botão chip na faixa ③ (importar, filtros caixa postal, ações LP…).
 * @param {object} props
 * @param {boolean} [props.active]
 * @param {boolean} [props.gold]
 */
export function HubStripChipButton({
  type = 'button',
  active = false,
  gold = false,
  className = '',
  children,
  ...rest
}) {
  const cls = [
    'eh-chip-btn',
    active ? 'eh-chip-btn--on' : '',
    gold ? 'eh-chip-btn--gold' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type={type} className={cls} {...rest}>
      {children}
    </button>
  );
}
