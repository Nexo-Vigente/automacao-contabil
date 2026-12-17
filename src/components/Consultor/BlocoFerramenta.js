'use client';

/**
 * BlocoFerramenta — passo do agente estilo Claude Code.
 *
 * compacto=true (modo Normal): executando = só bolinha pulsando; concluído = rótulo fechado.
 * compacto=false (Detalhado): linha completa + saída aberta.
 */

import { useState, useEffect } from 'react';
import { useMinimoVisivel } from './use-minimo-visivel';
import { resumoFerramenta } from './consultor-fase';

export default function BlocoFerramenta({
  passo, executando = false, abertoInicial = false, compacto = false, filho = false,
}) {
  const [aberto, setAberto] = useState(abertoInicial);
  const executandoVisivel = useMinimoVisivel(executando);

  useEffect(() => {
    setAberto(abertoInicial);
  }, [abertoInicial]);

  const resumo = filho ? '' : resumoFerramenta(passo);

  if (compacto && executandoVisivel) {
    return (
      <div className="cons-ferr cons-ferr--compacto cons-ferr--executando cons-ferr--entrada" aria-label={`${passo.rotulo}…`}>
        <div className="cons-ferr__linha cons-ferr__linha--estatico">
          <span className="cons-ferr__marca cons-ferr__marca--rodando" />
          <span className="cons-ferr__rotulo">{passo.rotulo}</span>
        </div>
        {resumo && <div className="cons-ferr__resumo">{resumo}</div>}
      </div>
    );
  }

  return (
    <div className={`cons-ferr${compacto ? ' cons-ferr--compacto' : ''}${filho ? ' cons-ferr--filho' : ''}`}>
      <button
        type="button"
        className="cons-ferr__linha"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        disabled={executando}
      >
        <span className={`cons-ferr__marca ${executando ? 'cons-ferr__marca--rodando' : ''}`} />
        <span className="cons-ferr__rotulo">{passo.rotulo}</span>
        {!compacto && <span className="cons-ferr__comando">{passo.comando}</span>}
        {!executando && (
          <svg className={`cons-ferr__chevron ${aberto ? 'cons-ferr__chevron--aberto' : ''}`}
            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
      </button>

      {resumo && !aberto && <div className="cons-ferr__resumo">{resumo}</div>}

      {aberto && !executando && passo.saida && (
        <pre className="cons-ferr__saida"><code>{passo.saida}</code></pre>
      )}
    </div>
  );
}
