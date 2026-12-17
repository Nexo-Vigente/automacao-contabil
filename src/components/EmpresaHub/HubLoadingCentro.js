'use client';

/**
 * Loading centralizado padrão do Empresa Hub e módulos embedded.
 * Visual único: spinner + texto, centralizado na área de conteúdo.
 * Estilos: `.ui-loading-centro` em `globals.css` (DESIGN.md §8).
 *
 * @param {{ text?: string, compact?: boolean }} props
 * @param {string} [props.text='Carregando…'] — mensagem abaixo do spinner
 * @param {boolean} [props.compact=false] — altura menor (ex.: rail da carteira)
 */
export default function HubLoadingCentro({ text = 'Carregando…', compact = false }) {
  const classe = compact
    ? 'ui-loading-centro ui-loading-centro--compact'
    : 'ui-loading-centro';

  return (
    <div className={classe} role="status" aria-live="polite" aria-busy="true">
      <div className="ui-loading-centro__inner">
        <span className="ui-loading-centro__spinner" aria-hidden />
        <p className="ui-loading-centro__text">{text}</p>
      </div>
    </div>
  );
}
