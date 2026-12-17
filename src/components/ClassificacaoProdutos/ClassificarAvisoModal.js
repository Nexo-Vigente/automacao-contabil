'use client';

/**
 * Modal de aviso — tokens do DESIGN (shell header/body/footer).
 * Ícone de alerta outline sem cor de status (herda --text-secondary).
 */
export function IconAlertaOutline({ size = 22 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

/**
 * @param {{
 *   aberto: boolean,
 *   titulo?: string,
 *   confirmarLabel?: string,
 *   cancelarLabel?: string | null,
 *   onConfirmar: () => void,
 *   onCancelar?: () => void,
 *   autoFocusConfirm?: boolean,
 *   children: import('react').ReactNode,
 * }} props
 */
export default function ClassificarAvisoModal({
  aberto,
  titulo = 'Antes de continuar',
  confirmarLabel = 'Entendi',
  cancelarLabel = null,
  onConfirmar,
  onCancelar,
  autoFocusConfirm = true,
  children,
}) {
  if (!aberto) return null;

  return (
    <div
      className="cp-modal-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && onCancelar) onCancelar();
      }}
    >
      <div
        className="cp-modal cp-modal--shell"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cp-aviso-titulo"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="cp-modal__header">
          <span className="cp-modal__icon" aria-hidden>
            <IconAlertaOutline />
          </span>
          <h2 id="cp-aviso-titulo" className="cp-modal__title">
            {titulo}
          </h2>
        </header>
        <div className="cp-modal__body ui-scroll-y">{children}</div>
        <footer className="cp-modal__footer">
          {cancelarLabel && onCancelar ? (
            <button type="button" className="ui-btn-ghost" onClick={onCancelar}>
              {cancelarLabel}
            </button>
          ) : null}
          <button
            type="button"
            className="ui-btn-primary"
            onClick={onConfirmar}
            autoFocus={autoFocusConfirm}
          >
            {confirmarLabel}
          </button>
        </footer>
      </div>
    </div>
  );
}

/** Texto padrão do aviso de responsabilidade (upload + classificar). */
export function AvisoResponsabilidadeConteudo() {
  return (
    <>
      <p className="cp-modal__lead">
        Este módulo é um <strong>apoio à classificação</strong>. Não substitui a análise
        do escritório nem a responsabilidade pela nota fiscal.
      </p>
      <ul className="cp-modal__list">
        <li>
          O sistema preenche só quando há <strong>amparo na legislação</strong> (NCM,
          PIS/COFINS, ICMS/CSOSN, CEST, reforma).
        </li>
        <li>
          Se a regra não for segura para o produto, o campo fica{' '}
          <strong>vazio com o motivo</strong> — não inventamos código.
        </li>
        <li>
          Sugestões de NCM ou CEST <strong>não gravam sozinhas</strong>: só entram se
          você aceitar na tela.
        </li>
        <li>
          A <strong>classificação final</strong> e o uso na emissão são de
          responsabilidade do escritório contábil.
        </li>
      </ul>

      <h3 className="cp-modal__sub">Bases oficiais usadas</h3>
      <ul className="cp-modal__list cp-modal__list--bases">
        <li>
          <strong>CEST</strong> — Convênio ICMS 142/2018 (CONFAZ)
        </li>
        <li>
          <strong>PIS/COFINS</strong> — SPED EFD-Contribuições 4.3.x (Receita Federal) +
          Lei 10.925/2004
        </li>
        <li>
          <strong>NCM / TEC</strong> — Nomenclatura oficial (Receita) · tabela interna
          NCM + reforma (IBS/CBS / cClassTrib)
        </li>
        <li>
          <strong>cBenef SP</strong> — Tabela cBenef SEFAZ-SP
        </li>
        <li>
          <strong>ST por UF</strong> — planilhas portal CONFAZ (Op. Interna = S): SP,
          PR, BA, PE, SE, GO, PA, MS
        </li>
        <li>
          <strong>ICMS SP</strong> — RICMS/SP Anexo I (isenções) e Anexo II (reduções
          de BC), legislação SEFAZ-SP
        </li>
        <li>
          <strong>CSOSN</strong> — Ajuste SINIEF 39/23, Anexo III-A · residual CST{' '}
          <code>00</code> — SINIEF Tabela B
        </li>
        <li>
          <strong>Perfil da empresa</strong> — regime, UF e CNAE cadastrados no hub
        </li>
      </ul>

      <p className="cp-modal__foot">
        Confira sempre o resultado antes de exportar ou emitir. Sem amparo legal, o
        campo permanece vazio.
      </p>
    </>
  );
}
