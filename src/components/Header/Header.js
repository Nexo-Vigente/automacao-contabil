'use client';

/**
 * Topo utilitário do rebrand.
 * A navegação global fica na sidebar escura. Aqui só entram breadcrumb,
 * busca, escritório, ambiente e avisos.
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useConsultorNotify } from '@/contexts/ConsultorNotifyContext';
import contabilService from '@/services/contabilService';
import ConfirmExclusaoModal from '@/components/ConfirmExclusaoModal/ConfirmExclusaoModal';
import EscritorioHeaderStatus from './EscritorioHeaderStatus';
import SerproConsumoHojeBadge from '@/components/Fiscal/SerproConsumoHojeBadge';
import CommandPalette from './CommandPalette';
import ThemeSwitcher from './ThemeSwitcher';
import './Header.css';

function contextoDaRota(pathname) {
  if (pathname.startsWith('/empresas')) return ['Meus clientes', 'Visão geral'];
  if (pathname.startsWith('/financeiro')) return ['Meu escritório', 'Financeiro'];
  if (pathname.startsWith('/config-escritorio')) return ['Meu escritório', 'Configurações'];
  if (pathname.startsWith('/escritorio')) return ['Meu escritório', 'Visão geral'];
  if (pathname.startsWith('/consultor')) return ['Consultor IA', 'Conversa'];
  if (pathname.startsWith('/ferramentas')) return ['Leis e ferramentas', 'Início'];
  if (pathname.startsWith('/leitor-lei')) return ['Leis e ferramentas', 'Leitor de leis'];
  if (pathname.startsWith('/cadastro')) return ['Leis e ferramentas', 'Pesquisar CNPJ'];
  if (pathname.startsWith('/noticias')) return ['Leis e ferramentas', 'Radar tributário'];
  if (pathname.startsWith('/agenda')) return ['Leis e ferramentas', 'Agenda de obrigações'];
  if (pathname.startsWith('/calculadora-tributos')) return ['Leis e ferramentas', 'Simulador de impostos'];
  if (pathname.startsWith('/cnae')) return ['Leis e ferramentas', 'Pesquisa CNAE'];
  if (pathname.startsWith('/leis')) return ['Leis e ferramentas', 'Leis'];
  if (pathname.startsWith('/suporte') || pathname.startsWith('/termos') || pathname.startsWith('/privacidade')) return ['Ajuda', 'Suporte'];
  return ['Meu escritório', 'Visão geral'];
}

export default function Header() {
  const { isAuthenticated, logout } = useAuth();
  const pathname = usePathname();
  const { unread } = useConsultorNotify();
  const [crumb, setCrumb] = useState(null);
  const [showModalExclusao, setShowModalExclusao] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorExclusao, setErrorExclusao] = useState(null);

  useEffect(() => {
    setCrumb(null);
  }, [pathname]);

  useEffect(() => {
    const onCrumb = (event) => {
      const section = event.detail?.section;
      const current = event.detail?.current;
      if (section && current) setCrumb([section, current]);
    };
    const onExcluir = () => {
      setErrorExclusao(null);
      setShowModalExclusao(true);
    };
    window.addEventListener('ci-breadcrumb', onCrumb);
    window.addEventListener('ci-excluir-conta', onExcluir);
    return () => {
      window.removeEventListener('ci-breadcrumb', onCrumb);
      window.removeEventListener('ci-excluir-conta', onExcluir);
    };
  }, []);

  const confirmarExclusao = async () => {
    if (deleting) return;
    setDeleting(true);
    setErrorExclusao(null);
    try {
      await contabilService.deleteAccount();
      logout();
      window.location.href = '/';
    } catch (err) {
      setErrorExclusao(err?.message || 'Erro ao excluir conta. Tente novamente.');
    } finally {
      setDeleting(false);
    }
  };

  const [contextoPrincipal, contextoAtual] = crumb || contextoDaRota(pathname);

  return (
    <header className="app-menubar app-menubar--util">
      <div className="app-menubar__contexto" aria-label="Localização atual">
        <span>{contextoPrincipal}</span>
        <span aria-hidden="true">/</span>
        <strong>{contextoAtual}</strong>
      </div>

      {isAuthenticated() && <CommandPalette />}

      <div className="app-menubar__right">
        {isAuthenticated() && <EscritorioHeaderStatus />}
        {isAuthenticated() && <SerproConsumoHojeBadge />}
        <ThemeSwitcher />
        <Link
          href="/consultor"
          className="app-menubar__bell"
          aria-label={unread > 0 ? `${unread} aviso(s) do consultor` : 'Avisos'}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9" />
            <path d="M10 20a2 2 0 0 0 4 0" />
          </svg>
          {unread > 0 && <i>{unread > 9 ? '9+' : unread}</i>}
        </Link>
      </div>

      {showModalExclusao && (
        <ConfirmExclusaoModal
          onConfirm={confirmarExclusao}
          onCancel={() => { if (!deleting) { setShowModalExclusao(false); setErrorExclusao(null); } }}
          loading={deleting}
          error={errorExclusao}
        />
      )}
    </header>
  );
}
