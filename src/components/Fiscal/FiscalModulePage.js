'use client';

import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import { useFiscalPage, formatCnpj } from '@/hooks/useFiscalPage';
import '../../app/fiscal-modulos.css';

/**
 * Layout padrão dos módulos fiscais (Serpro / NFS-e) com gate de login.
 */
export default function FiscalModulePage({
  title,
  subtitle,
  headerActions,
  children,
  footerNote,
  wide = false,
}) {
  const { token, authLoading } = useFiscalPage();

  if (!authLoading && !token) {
    return <LoginPrompt />;
  }

  return (
    <div className={`fis-page${wide ? ' fis-page--wide' : ''}`}>
      <header className="fis-header">
        {title ? <h1 className="fis-title">{title}</h1> : null}
        {subtitle && <p className="fis-subtitle">{subtitle}</p>}
      </header>

      {title ? null : headerActions}

      {children}

      {footerNote && (
        <p className="fis-subtitle" style={{ marginTop: 16 }}>
          {footerNote}
        </p>
      )}
    </div>
  );
}

export function FiscalEmpresaSelect({ empresas, value, onChange, label = 'Empresa' }) {
  return (
    <>
      <label className="fis-label">{label}</label>
      <select
        className="fis-select"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
      >
        <option value="">Selecione…</option>
        {empresas.map((em) => (
          <option key={em.id} value={em.id}>
            {em.razao_social} — {formatCnpj(em.cnpj)}
          </option>
        ))}
      </select>
    </>
  );
}

export function FiscalEmBreve({ acao = 'Executar' }) {
  return (
    <div className="fis-card">
      <p className="fis-subtitle" style={{ margin: 0 }}>
        Este módulo será habilitado em breve.
      </p>
      <button className="fis-btn" type="button" disabled style={{ marginTop: 12, opacity: 0.6 }}>
        {acao} (em breve)
      </button>
    </div>
  );
}
