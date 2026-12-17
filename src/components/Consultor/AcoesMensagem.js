'use client';

import { useEffect, useState } from 'react';
import { IconeCopiar, IconePlay, IconePararAudio } from './icones';
import {
  copiarTexto,
  falarTexto,
  pararFala,
  estaFalando,
  suportaFala,
  prepararVozes,
} from './consultor-voz';

/**
 * Acoes no rodape da resposta (estilo Claude): copiar e ouvir.
 * @param {{ texto: string, streaming?: boolean }} props
 */
export default function AcoesMensagem({ texto, streaming = false }) {
  const [copiado, setCopiado] = useState(false);
  const [lendo, setLendo] = useState(false);
  const podeOuvir = suportaFala();
  const visivel = !streaming && String(texto || '').trim().length > 0;

  useEffect(() => {
    prepararVozes();
    return () => pararFala();
  }, []);

  useEffect(() => {
    if (streaming && lendo) {
      pararFala();
      setLendo(false);
    }
  }, [streaming, lendo]);

  if (!visivel) return null;

  async function aoCopiar() {
    const ok = await copiarTexto(texto);
    if (!ok) return;
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1800);
  }

  function aoOuvir() {
    if (lendo || estaFalando()) {
      pararFala();
      setLendo(false);
      return;
    }
    const ok = falarTexto(texto, {
      onStart: () => setLendo(true),
      onEnd: () => setLendo(false),
    });
    if (!ok) setLendo(false);
  }

  return (
    <div className="cons-acoes" aria-label="Acoes da mensagem">
      <button
        type="button"
        className="cons-acoes__btn"
        onClick={aoCopiar}
        title={copiado ? 'Copiado!' : 'Copiar mensagem'}
        aria-label={copiado ? 'Copiado' : 'Copiar mensagem'}
      >
        <IconeCopiar size={15} />
        {copiado && <span className="cons-acoes__dica">Copiado</span>}
      </button>
      {podeOuvir && (
        <button
          type="button"
          className={`cons-acoes__btn${lendo ? ' cons-acoes__btn--ativo' : ''}`}
          onClick={aoOuvir}
          title={lendo ? 'Parar leitura' : 'Ouvir mensagem'}
          aria-label={lendo ? 'Parar leitura' : 'Ouvir mensagem'}
        >
          {lendo ? <IconePararAudio size={15} /> : <IconePlay size={15} />}
        </button>
      )}
    </div>
  );
}
