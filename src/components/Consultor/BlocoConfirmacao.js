'use client';

/**
 * Card de confirmacao para acoes de escrita do Consultor (cadastro, edicao, CPS).
 * O contador confirma ou cancela; o pai envia a mensagem ao agente.
 */

function resumoPreview(preview) {
  const linhas = String(preview || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12);
  return linhas.join('\n');
}

export default function BlocoConfirmacao({
  passo,
  disabled = false,
  onConfirmar,
  onCancelar,
}) {
  const resolvido = passo.resolvido === 'confirmado' || passo.resolvido === 'cancelado';

  return (
    <div className={`cons-conf ${resolvido ? 'cons-conf--resolvido' : ''}`}>
      <div className="cons-conf__topo">
        <span className="cons-conf__icone" aria-hidden="true">!</span>
        <div className="cons-conf__titulo">{passo.titulo || 'Confirmar acao'}</div>
      </div>
      <pre className="cons-conf__preview">{resumoPreview(passo.preview)}</pre>
      {passo.resolvido === 'confirmado' && (
        <div className="cons-conf__status cons-conf__status--ok">Confirmado - aplicando...</div>
      )}
      {passo.resolvido === 'cancelado' && (
        <div className="cons-conf__status cons-conf__status--off">Cancelado</div>
      )}
      {!resolvido && (
        <div className="cons-conf__acoes">
          <button
            type="button"
            className="cons-conf__btn cons-conf__btn--ok"
            disabled={disabled}
            onClick={() => onConfirmar?.(passo)}
          >
            Confirmar
          </button>
          <button
            type="button"
            className="cons-conf__btn cons-conf__btn--off"
            disabled={disabled}
            onClick={() => onCancelar?.(passo)}
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
}
