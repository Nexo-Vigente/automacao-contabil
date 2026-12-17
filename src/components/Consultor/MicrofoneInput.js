'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { IconeMicrofone } from './icones';
import {
  criarReconhecimento,
  suportaMicrofone,
  bipMicrofone,
  LIMITE_ENTRADA_VOZ,
} from './consultor-voz';

/**
 * Botao de ditado por voz no input (estilo Claude / apps Flutter).
 * Web Speech API - gratuito, sem backend. Melhor no Chrome/Edge.
 */
export default function MicrofoneInput({
  valor,
  onChange,
  onAjustarAltura,
  campoRef,
  disabled = false,
}) {
  const [ouvindo, setOuvindo] = useState(false);
  const [aviso, setAviso] = useState('');
  const recRef = useRef(null);
  const baseRef = useRef('');
  const ouvindoRef = useRef(false);

  const disponivel = suportaMicrofone();

  const parar = useCallback(() => {
    ouvindoRef.current = false;
    setOuvindo(false);
    const rec = recRef.current;
    recRef.current = null;
    if (!rec) return;
    try {
      if (typeof rec.abort === 'function') rec.abort();
      else rec.stop();
    } catch { /* ignora */ }
  }, []);

  useEffect(() => () => parar(), [parar]);

  // Desliga o microfone ao enviar mensagem (enviando=true) ou campo bloqueado.
  useEffect(() => {
    if (disabled) parar();
  }, [disabled, parar]);

  const aplicarTexto = useCallback((texto) => {
    const cortado = String(texto || '').slice(0, LIMITE_ENTRADA_VOZ);
    onChange(cortado);
    requestAnimationFrame(() => {
      if (campoRef?.current) onAjustarAltura?.(campoRef.current);
    });
    if (texto.length > LIMITE_ENTRADA_VOZ) {
      setAviso(`Limite de ${LIMITE_ENTRADA_VOZ.toLocaleString('pt-BR')} caracteres`);
      setTimeout(() => setAviso(''), 2500);
    }
  }, [onChange, onAjustarAltura, campoRef]);

  const iniciar = useCallback(() => {
    const rec = criarReconhecimento();
    if (!rec) {
      setAviso('Microfone indisponivel neste navegador');
      setTimeout(() => setAviso(''), 2500);
      return;
    }

    baseRef.current = String(valor || '').trim();
    recRef.current = rec;
    ouvindoRef.current = true;
    setOuvindo(true);
    setAviso('');

    rec.onresult = (event) => {
      let final = '';
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const trecho = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) final += trecho;
        else interim += trecho;
      }
      if (final) {
        baseRef.current = baseRef.current
          ? `${baseRef.current} ${final.trim()}`.trim()
          : final.trim();
      }
      const composto = interim
        ? (baseRef.current ? `${baseRef.current} ${interim.trim()}` : interim.trim())
        : baseRef.current;
      aplicarTexto(composto);
    };

    rec.onerror = (e) => {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      setAviso('Nao foi possivel captar a voz');
      setTimeout(() => setAviso(''), 2500);
      parar();
    };

    rec.onend = () => {
      if (!ouvindoRef.current || recRef.current !== rec) return;
      try { rec.start(); } catch { parar(); }
    };

    try {
      rec.start();
    } catch {
      setAviso('Permita o microfone no navegador');
      setTimeout(() => setAviso(''), 2500);
      parar();
    }
  }, [valor, aplicarTexto, parar]);

  function toggle() {
    if (disabled) return;
    if (ouvindo) {
      bipMicrofone('fim');
      parar();
    } else {
      bipMicrofone('inicio');
      iniciar();
    }
  }

  if (!disponivel) return null;

  return (
    <div className="cons__mic-wrap">
      <button
        type="button"
        className={`cons__mic${ouvindo ? ' cons__mic--ativo' : ''}`}
        onClick={toggle}
        disabled={disabled}
        title={ouvindo ? 'Parar ditado' : 'Falar mensagem (Chrome/Edge)'}
        aria-label={ouvindo ? 'Parar ditado' : 'Falar mensagem'}
        aria-pressed={ouvindo}
      >
        <IconeMicrofone size={17} />
      </button>
      {ouvindo && (
        <span className="cons__mic-ouvindo" role="status" aria-live="polite">
          <span className="cons__mic-ouvindo-dot" />
          Ouvindo… pode falar
        </span>
      )}
      {aviso && <span className="cons__mic-aviso" role="status">{aviso}</span>}
    </div>
  );
}
