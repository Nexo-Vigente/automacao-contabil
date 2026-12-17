'use client';

import { useState, useEffect } from 'react';
import BlocoFerramenta from './BlocoFerramenta';
import { rotuloFilho, rotuloGrupoComProgresso, resumoGrupoFerramentas } from './transcript-grupo';
import { useMinimoVisivel } from './use-minimo-visivel';

export default function BlocoFerramentaGrupo({
  nome, filhos, detalhado = false, compacto = true,
}) {
  const [aberto, setAberto] = useState(detalhado);
  const executando = filhos.some((f) => f.passo.saida == null);
  const executandoVisivel = useMinimoVisivel(executando);
  const rotulo = rotuloGrupoComProgresso(nome, filhos);
  const resumo = resumoGrupoFerramentas(filhos);

  useEffect(() => {
    setAberto(detalhado);
  }, [detalhado]);

  const linhaResumo = resumo && !aberto ? (
    <div className="cons-ferr__resumo">{resumo}</div>
  ) : null;

  if (compacto && executandoVisivel && !aberto) {
    return (
      <div className="cons-ferr-grupo cons-ferr-grupo--executando cons-ferr--entrada" aria-label={`${rotulo} em andamento`}>
        <button
          type="button"
          className="cons-ferr__linha"
          onClick={() => setAberto(true)}
          aria-expanded={false}
        >
          <span className="cons-ferr__marca cons-ferr__marca--rodando" />
          <span className="cons-ferr__rotulo">{rotulo}</span>
          <svg className="cons-ferr__chevron" width="12" height="12" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
        {linhaResumo}
      </div>
    );
  }

  return (
    <div className="cons-ferr-grupo">
      <button
        type="button"
        className="cons-ferr__linha"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
      >
        <span className={`cons-ferr__marca ${executandoVisivel ? 'cons-ferr__marca--rodando' : ''}`} />
        <span className="cons-ferr__rotulo">{rotulo}</span>
        {!executando && (
          <svg className={`cons-ferr__chevron ${aberto ? 'cons-ferr__chevron--aberto' : ''}`}
            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
        {executando && aberto && (
          <span className="cons-ferr-grupo__andamento">
            {filhos.filter((f) => f.passo.saida != null).length}/{filhos.length}
          </span>
        )}
      </button>

      {linhaResumo}

      {aberto && (
        <div className="cons-ferr-grupo__filhos">
          {filhos.map(({ passo, indice }) => (
            <BlocoFerramenta
              key={indice}
              passo={{ ...passo, rotulo: rotuloFilho(passo, nome) }}
              executando={passo.saida == null}
              abertoInicial={detalhado}
              compacto={compacto}
              filho
            />
          ))}
        </div>
      )}
    </div>
  );
}
