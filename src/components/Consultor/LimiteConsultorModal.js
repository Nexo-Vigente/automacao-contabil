/**
 * LimiteConsultorModal - limite mensal de IA do escritorio atingido.
 */
'use client';

import { linkWhatsapp, plataforma } from '@/lib/plataforma';

function montarLinkWhatsApp(nomeEscritorio) {
  const texto = [
    `Olá! Preciso usar o Consultor IA na plataforma ${plataforma.nome}.`,
    nomeEscritorio ? `Escritório: ${nomeEscritorio}` : '',
    'Podem me ajudar?',
  ].filter(Boolean).join('\n');
  return linkWhatsapp(texto);
}

export default function LimiteConsultorModal({ aberto, onFechar, nomeEscritorio }) {
  if (!aberto) return null;

  const link = montarLinkWhatsApp(nomeEscritorio);

  return (
    <>
      <div className="cons-limite__backdrop" onClick={onFechar} aria-hidden />
      <div className="cons-limite" role="dialog" aria-labelledby="cons-limite-titulo">
        <h2 id="cons-limite-titulo" className="cons-limite__titulo">Limite de IA atingido</h2>
        <p className="cons-limite__texto">
          O limite de uso do Consultor neste mes foi atingido.
          Entre em contato conosco para continuar usando a IA.
        </p>
        <div className="cons-limite__acoes">
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="cons-limite__wa"
          >
            Chamar no WhatsApp
          </a>
          <button type="button" className="cons-limite__fechar" onClick={onFechar}>
            Fechar
          </button>
        </div>
      </div>
    </>
  );
}
