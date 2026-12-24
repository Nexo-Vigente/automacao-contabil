'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useConsultorNotify } from '@/contexts/ConsultorNotifyContext';
import { useAuth } from '@/contexts/AuthContext';
import { tenantTemModulo } from '@/lib/entitlements';
import useTenantModulos from '@/hooks/useTenantModulos';
import './Sidebar.css';

const GRUPOS = [
  {
    id: 'escritorio',
    href: '/escritorio',
    label: 'Meu escritório',
    icon: 'dashboard',
    match: ['/escritorio', '/financeiro', '/config-escritorio'],
    filhos: [
      { href: '/escritorio', label: 'Visão geral', exata: true },
      { href: '/financeiro', label: 'Financeiro' },
      { href: '/config-escritorio', label: 'Configurações do escritório', exata: true },
    ],
  },
  {
    id: 'clientes',
    href: '/empresas-hub?overview=1',
    label: 'Meus clientes',
    icon: 'empresas',
    modulo: 'base',
    match: ['/empresas-hub', '/empresas-quadro'],
  },
  {
    id: 'ferramentas',
    href: '/ferramentas',
    label: 'Leis e ferramentas',
    icon: 'leitorLei',
    match: ['/ferramentas', '/leis', '/leitor-lei', '/cnae', '/calculadora-tributos', '/noticias', '/cadastro', '/agenda'],
    filhos: [
      { href: '/ferramentas', label: 'Início', exata: true },
      { href: '/leitor-lei', label: 'Leitor de leis' },
      { href: '/cadastro', label: 'Pesquisar CNPJ' },
      { href: '/noticias', label: 'Radar tributário' },
      { href: '/agenda', label: 'Agenda de obrigações' },
      { href: '/calculadora-tributos', label: 'Simulador de impostos' },
      { href: '/cnae', label: 'Pesquisa CNAE' },
    ],
  },
  {
    id: 'consultor',
    href: '/consultor',
    label: 'Consultor IA',
    icon: 'consultor',
    modulo: 'consultor',
    match: ['/consultor'],
    filhos: [
      { id: 'nova', label: 'Nova conversa' },
      { id: 'historico', label: 'Histórico' },
      { id: 'fontes', label: 'Fontes e estudos' },
    ],
  },
];

const STORAGE_KEY = 'nexo-sidebar-expanded';

const icons = {
  dashboard: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
  ),
  consultor: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3a7 7 0 0 0-4 12.7V19a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-3.3A7 7 0 0 0 12 3z"/><path d="M9 22h6"/></svg>
  ),
  chat: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
  ),
  agenda: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
  ),
  cadastro: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
  ),
  empresas: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/><path d="M9 9v.01"/><path d="M9 12v.01"/><path d="M9 15v.01"/><path d="M9 18v.01"/></svg>
  ),
  cnae: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/><path d="M11 8v6"/><path d="M8 11h6"/></svg>
  ),
  leis: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M8 7h8"/><path d="M8 11h8"/></svg>
  ),
  leitorLei: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H11v16H4.5A2.5 2.5 0 0 0 2 21.5z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H13v16h6.5a2.5 2.5 0 0 1 2.5 2.5z"/><path d="M15 8h4"/><path d="M15 12h4"/></svg>
  ),
  noticias: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6z"/></svg>
  ),
  calculadora: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="10" x2="8" y2="10.01"/><line x1="12" y1="10" x2="12" y2="10.01"/><line x1="16" y1="10" x2="16" y2="10.01"/><line x1="8" y1="14" x2="8" y2="14.01"/><line x1="12" y1="14" x2="12" y2="14.01"/><line x1="16" y1="14" x2="16" y2="14.01"/><line x1="8" y1="18" x2="8" y2="18.01"/><line x1="12" y1="18" x2="12" y2="18.01"/><line x1="16" y1="18" x2="16" y2="18.01"/></svg>
  ),
  nota: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 2v20l2-1.5L9 22l2-1.5L13 22l2-1.5L17 22l2-1.5L21 22V2"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="13" y2="16"/></svg>
  ),
  das: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
  ),
  situacao: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
  ),
  dctf: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
  ),
  mit: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>
  ),
  obrigacoes: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
  ),
  esocial: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
  ),
  faturamento: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
  ),
  procuracao: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
  ),
  pagamento: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
  ),
  caixa: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
  ),
  defis: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20V10"/><path d="M18 20V4"/><path d="M6 20v-4"/></svg>
  ),
  financeiro: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
  ),
  contabilidade: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M8 7h8"/><path d="M8 11h6"/></svg>
  ),
  config: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
  ),
};

function rotaDoGrupo(pathname, item) {
  return (item.match || []).some(
    (rota) => pathname === rota || (rota !== '/' && pathname.startsWith(`${rota}/`)),
  );
}

function filhoAtivo(pathname, hash, item) {
  if (!item.href) return false;
  if (item.href.includes('#')) return `${pathname}${hash}` === item.href;
  if (item.exata) return pathname === item.href && !hash;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

const BRAND_CI_NOME = 'Nexo Automação Contábil';
const LOGO_CI_CLARO = '/logo-nexo.svg';
const LOGO_CI_ESCURO = '/logo-nexo-claro.svg';

function temaAtual() {
  try {
    const t = document.documentElement.getAttribute('data-theme') || 'light';
    return t === 'dark' ? 'dark' : 'light';
  } catch (_) {
    return 'light';
  }
}

function brandCi(tema = temaAtual()) {
  return {
    nome: BRAND_CI_NOME,
    logoSrc: tema === 'dark' ? LOGO_CI_ESCURO : LOGO_CI_CLARO,
    iniciais: 'CI',
  };
}

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { unread, streaming } = useConsultorNotify();
  const { user, token, logout, openLoginModal } = useAuth();
  const logado = !!token;
  const [expanded, setExpanded] = useState(true);
  const [aberto, setAberto] = useState(null);
  const [hash, setHash] = useState('');
  const [brand, setBrand] = useState(() => brandCi('light'));
  const { modulos } = useTenantModulos();

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored !== null) setExpanded(stored === 'true');
    } catch (_) {}
  }, []);

  /* Logo Nexo — claro/escuro só troca o arquivo. */
  useEffect(() => {
    setBrand(brandCi(temaAtual()));
    const onTheme = () => setBrand(brandCi(temaAtual()));
    window.addEventListener('ci-theme-change', onTheme);
    return () => window.removeEventListener('ci-theme-change', onTheme);
  }, []);

  // 📱 Mobile: a sidebar vira drawer — começa FECHADA (não cobre o conteúdo).
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const closeIfMobile = () => { if (mq.matches) setExpanded(false); };
    closeIfMobile();
    mq.addEventListener('change', closeIfMobile);
    return () => mq.removeEventListener('change', closeIfMobile);
  }, []);

  // Fecha o drawer ao navegar (só no mobile; no desktop não mexe).
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) {
      setExpanded(false);
    }
  }, [pathname]);

  useEffect(() => {
    const sync = () => setHash(window.location.hash || '');
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [pathname]);

  const grupos = GRUPOS.filter((item) => !item.modulo || tenantTemModulo(modulos, item.modulo));

  useEffect(() => {
    const grupo = grupos.find((item) => rotaDoGrupo(pathname, item));
    if (grupo) setAberto(grupo.id);
  }, [pathname]);

  function persistir(abertoMenu) {
    try { localStorage.setItem(STORAGE_KEY, String(abertoMenu)); } catch (_) {}
  }

  function toggle() {
    setExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, String(next));
      } catch (_) {}
      return next;
    });
  }

  function alternarGrupo(item) {
    const naArea = rotaDoGrupo(pathname, item);
    const temSub = Boolean(item.filhos?.length);
    if (!temSub) {
      if (!expanded) {
        setExpanded(true);
        persistir(true);
      }
      if (!naArea) router.push(item.href);
      return;
    }
    if (!expanded) {
      setExpanded(true);
      persistir(true);
      setAberto(item.id);
      if (!naArea) router.push(item.href);
      return;
    }
    if (!naArea) {
      setAberto(item.id);
      router.push(item.href);
      return;
    }
    setAberto((atual) => (atual === item.id ? null : item.id));
  }

  return (
    <div className="app-sidebar-wrap">
      <aside className={`app-sidebar ${expanded ? '' : 'app-sidebar--collapsed'}`}>
        <div className="app-sidebar__brand-row">
          <Link
            href="/escritorio"
            className="app-sidebar__brand"
            title={brand.nome}
            aria-label={brand.nome}
          >
            <span className="app-sidebar__brand-mark" aria-hidden="true">
              <img className="app-sidebar__brand-logo" src={brand.logoSrc} alt="" />
              <img className="app-sidebar__brand-icone" src="/icone-nexo.svg" alt="" />
            </span>
            {expanded && (
              <span className="app-sidebar__brand-copy">
                <strong>{brand.nome}</strong>
              </span>
            )}
          </Link>
        </div>
        <nav className="app-sidebar__nav">
          {grupos.map((item) => {
            const ativo = rotaDoGrupo(pathname, item);
            const temSub = Boolean(item.filhos?.length);
            const abertoEste = expanded && temSub && aberto === item.id;
            const filhos = item.filhos || [];
            return (
              <div key={item.id} className={`app-sidebar__grupo${abertoEste ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className={`app-sidebar__link${ativo ? ' app-sidebar__link--active' : ''}`}
                  aria-expanded={abertoEste}
                  title={!expanded ? item.label : undefined}
                  onClick={() => alternarGrupo(item)}
                >
                  <span className="app-sidebar__icon-wrap">
                    <span className="app-sidebar__icon">{icons[item.icon]}</span>
                    {item.icon === 'consultor' && (unread > 0 || streaming) && (
                      <span
                        className={`app-sidebar__badge${streaming ? ' app-sidebar__badge--live' : ''}`}
                        aria-label={streaming ? 'Consultor processando' : `${unread} resposta(s) não lida(s)`}
                      >
                        {streaming ? '…' : (unread > 9 ? '9+' : unread)}
                      </span>
                    )}
                  </span>
                  {expanded && <span className="app-sidebar__label">{item.label}</span>}
                  {expanded && temSub && <span className="app-sidebar__chevron" aria-hidden="true" />}
                </button>
                {abertoEste && (
                  <div className="app-sidebar__sub">
                    {filhos.map((filho) => (
                      filho.href ? (
                        <Link
                          key={filho.href}
                          href={filho.href}
                          className={filhoAtivo(pathname, hash, filho) ? 'is-active' : ''}
                        >
                          {filho.label}
                        </Link>
                      ) : (
                        <button
                          key={filho.id}
                          type="button"
                          onClick={() => {
                            if (pathname !== '/consultor') router.push('/consultor');
                            window.dispatchEvent(new CustomEvent('ci-consultor-nav', { detail: filho.id }));
                          }}
                        >
                          {filho.label}
                        </button>
                      )
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <footer className="app-sidebar__footer">
          <Link href="/suporte" className="app-sidebar__footer-link" title="Ajuda">
            <span className="app-sidebar__footer-icon">?</span>
            {expanded && <span>Ajuda</span>}
          </Link>
          <Link href="/config-escritorio" className="app-sidebar__footer-link" title="Configurações">
            <span className="app-sidebar__footer-icon">⚙</span>
            {expanded && <span>Configurações</span>}
          </Link>
          <button
            type="button"
            className="app-sidebar__account"
            onClick={logado ? logout : openLoginModal}
            onContextMenu={(e) => {
              if (!logado) return;
              e.preventDefault();
              window.dispatchEvent(new CustomEvent('ci-excluir-conta'));
            }}
            title={logado ? 'Sair da plataforma' : 'Entrar na plataforma'}
          >
            <span className="app-sidebar__avatar">{String(user?.name || 'CI').trim().charAt(0).toUpperCase()}</span>
            {expanded && (
              <span className="app-sidebar__account-copy">
                <strong>{user?.name || 'Entrar'}</strong>
                <small>{logado ? 'Sair da plataforma' : 'Acessar plataforma'}</small>
              </span>
            )}
          </button>
        </footer>
      </aside>
      <button
        type="button"
        className="app-sidebar__toggle"
        onClick={toggle}
        aria-label={expanded ? 'Recolher menu' : 'Expandir menu'}
        title={expanded ? 'Recolher menu' : 'Expandir menu'}
      >
        {expanded ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6"/></svg>
        )}
      </button>
      {expanded && (
        <div
          className="app-sidebar__backdrop"
          onClick={() => setExpanded(false)}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
