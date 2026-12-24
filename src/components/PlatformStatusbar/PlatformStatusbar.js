'use client';

import './PlatformStatusbar.css';
import { plataforma } from '@/lib/plataforma';
import VersaoSistema from './VersaoSistema';

export default function PlatformStatusbar() {
  return (
    <footer className="platform-statusbar" aria-label={`${plataforma.nome} — contato`}>
      <span className="platform-statusbar__item platform-statusbar__item--acc">{plataforma.razao}</span>
      {plataforma.cnpj ? (
        <span className="platform-statusbar__item">CNPJ <b>{plataforma.cnpj}</b></span>
      ) : null}
      <span className="platform-statusbar__push" />
      {plataforma.whats ? (
        <a className="platform-statusbar__item platform-statusbar__link" href={`https://wa.me/${plataforma.whats}`} target="_blank" rel="noopener noreferrer">{plataforma.whatsLabel || 'WhatsApp'}</a>
      ) : null}
      {plataforma.email ? (
        <a className="platform-statusbar__item platform-statusbar__link" href={`mailto:${plataforma.email}`}>{plataforma.email}</a>
      ) : null}
      <VersaoSistema />
      <a className="platform-statusbar__item platform-statusbar__link" href="/suporte">Suporte</a>
      <a className="platform-statusbar__item platform-statusbar__link platform-statusbar__opcional" href="/termos">Termos</a>
      <a className="platform-statusbar__item platform-statusbar__link platform-statusbar__opcional" href="/privacidade">Privacidade</a>
    </footer>
  );
}
