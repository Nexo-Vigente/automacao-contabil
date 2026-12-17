'use client';

import './ferramentas.css';
import Link from 'next/link';

const ICONS = {
  book: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" />
      <path d="M8 7h8M8 11h6" />
    </svg>
  ),
  building: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 21V5l8-2 8 2v16" />
      <path d="M9 21v-6h6v6M9 9h.01M15 9h.01M9 13h.01M15 13h.01" />
    </svg>
  ),
  radar: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 12l6-4" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  ),
  calendar: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </svg>
  ),
  calc: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01" />
    </svg>
  ),
  search: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5M11 8v6M8 11h6" />
    </svg>
  ),
};

const FERRAMENTAS = [
  { href: '/leitor-lei', titulo: 'Leitor de leis', texto: 'Consulte leis, decretos, atos normativos e atualizações.', icon: 'book' },
  { href: '/cadastro', titulo: 'Pesquisar CNPJ', texto: 'Consulte a situação cadastral, atividades e dados da empresa.', icon: 'building' },
  { href: '/noticias', titulo: 'Radar tributário', texto: 'Acompanhe mudanças relevantes na legislação tributária.', icon: 'radar' },
  { href: '/agenda', titulo: 'Agenda de obrigações', texto: 'Consulte prazos e obrigações fiscais, contábeis e trabalhistas.', icon: 'calendar' },
  { href: '/calculadora-tributos', titulo: 'Simulador de impostos', texto: 'Simule os impostos do dia a dia do escritório.', icon: 'calc' },
  { href: '/cnae', titulo: 'Pesquisa CNAE', texto: 'Localize atividades e o enquadramento correspondente.', icon: 'search' },
];

export default function FerramentasPage() {
  return (
    <div className="rb-page ui-scroll-y">
      <header className="rb-page__head">
        <div>
          <h1>Leis e ferramentas</h1>
          <p>Pesquise, acompanhe e interprete informações contábeis e tributárias.</p>
        </div>
      </header>
      <div className="rb-tool-grid">
        {FERRAMENTAS.map((item) => (
          <Link key={item.href} href={item.href} className="rb-tool-card">
            <span className="rb-tool-card__icon">{ICONS[item.icon]}</span>
            <span className="rb-tool-card__body">
              <strong>{item.titulo}</strong>
              <span>{item.texto}</span>
            </span>
            <em aria-hidden="true">→</em>
          </Link>
        ))}
      </div>
    </div>
  );
}
