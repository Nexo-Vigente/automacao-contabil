'use client';

import { useEffect, useMemo, useState } from 'react';

function montarTexto(nomeEscritorio) {
  const nome = String(nomeEscritorio || '').trim();
  if (nome) {
    return `Ol\u00e1, ${nome}. Seja bem-vindo! Como posso te ajudar hoje?`;
  }
  return 'Ol\u00e1! Seja bem-vindo ao Consultor. Como posso te ajudar hoje?';
}

/**
 * Boas-vindas com efeito de digitacao ao abrir conversa vazia.
 * Recebe nome do parent (Consultor.js) — uma unica fonte via /api/consultor/config.
 * @param {{ conversaId?: string, nomeEscritorio?: string, configPronta?: boolean }} props
 */
const SUGESTOES = [
  'Pesquise uma dúvida tributária e explique de forma prática.',
  'Faça um estudo interno com fatos, base legal, riscos e pendências.',
  'Analise uma empresa da carteira com os dados disponíveis.',
];

export default function ConsultorWelcome({ conversaId, nomeEscritorio = '', configPronta = false, onPrompt }) {
  const [display, setDisplay] = useState('');
  const [done, setDone] = useState(false);

  const textoCompleto = useMemo(() => montarTexto(nomeEscritorio), [nomeEscritorio]);

  // Nova conversa: reinicia digitacao (nao depende de textoCompleto — evita reset ao digitar).
  useEffect(() => {
    if (!configPronta) return;
    setDisplay('');
    setDone(false);
  }, [conversaId, configPronta]);

  useEffect(() => {
    if (!configPronta || done) return;
    if (display.length >= textoCompleto.length) {
      setDone(true);
      return;
    }
    const t = setTimeout(() => {
      setDisplay(textoCompleto.slice(0, display.length + 1));
    }, 40);
    return () => clearTimeout(t);
  }, [display, done, textoCompleto, configPronta]);

  if (!configPronta) {
    return (
      <div className="cons__vazio">
        <div className="cons-welcome">
          <p className="cons-welcome__msg">
            <span className="cons-welcome__cursor" aria-hidden>|</span>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="cons__vazio">
      <div className="cons-welcome">
        <p className="cons-welcome__msg">
          {display}
          {!done && <span className="cons-welcome__cursor" aria-hidden>|</span>}
        </p>
        {done && (
          <div className="cons-welcome__acoes">
            {SUGESTOES.map((s) => (
              <button key={s} type="button" onClick={() => onPrompt?.(s)}>{s}</button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
