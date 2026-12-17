'use client';

import { formatCnpj } from '@/hooks/useFiscalPage';

/**
 * Barra compacta de filtros fiscais (empresa, período, ação).
 * Evita cards grandes com selects em largura total.
 */
export function FiscalToolbar({ children, className = '' }) {
  return <div className={`fis-toolbar ${className}`.trim()}>{children}</div>;
}

export function FiscalToolbarField({ label, htmlFor, variant = 'default', children }) {
  return (
    <div className={`fis-toolbar__field fis-toolbar__field--${variant}`}>
      {label && (
        <label className="fis-toolbar__label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {children}
    </div>
  );
}

export function FiscalToolbarSelect({ id, value, onChange, children, required, disabled }) {
  return (
    <select
      id={id}
      className="fis-toolbar__select"
      value={value}
      onChange={onChange}
      required={required}
      disabled={disabled}
    >
      {children}
    </select>
  );
}

export function FiscalToolbarActions({ children }) {
  return <div className="fis-toolbar__actions">{children}</div>;
}

export function FiscalToolbarExtra({ children }) {
  return <div className="fis-toolbar__extra">{children}</div>;
}

export function FiscalEmpresaOptions({
  empresas,
  placeholder = 'Selecione…',
  showRegime = false,
}) {
  return (
    <>
      <option value="">{placeholder}</option>
      {(empresas || []).map((em) => (
        <option key={em.id} value={em.id}>
          {em.razao_social} — {formatCnpj(em.cnpj)}
          {showRegime && em.regime_tributario ? ` (${em.regime_tributario})` : ''}
        </option>
      ))}
    </>
  );
}
