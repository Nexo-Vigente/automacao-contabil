'use client';

/**
 * BUSCA GLOBAL (⌘K) — o centro de gravidade do layout B.
 *
 * No layout B a carteira não fica numa coluna: você acha a empresa pela
 * busca. Sem isto, o B seria só «o A com a coluna escondida». Por isso a
 * caixa aparece na menubar quando `data-layout="b"` — e o atalho ⌘K / Ctrl+K
 * abre em qualquer layout, porque quem já decorou o atalho não quer trocar de
 * layout para usá-lo.
 *
 * Busca duas coisas: EMPRESA (nome ou nº da pasta, sem acento) e PÁGINA (os
 * mesmos destinos dos menus). Nada de rede nova: a carteira sai do cache SWR
 * que o hub já preencheu.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { hubUrl } from '@/lib/hubRoutes';

const PAGINAS = [
  { label: 'Dashboard', href: '/' },
  { label: 'Carteira de empresas', href: '/empresas-hub' },
  { label: 'Quadro / pipeline', href: '/empresas-quadro' },
  { label: 'Financeiro', href: '/financeiro' },
  { label: 'Config escritório', href: '/config-escritorio' },
  { label: 'Consultor IA', href: '/consultor' },
  { label: 'Leitor de Lei', href: '/leitor-lei' },
  { label: 'Pesquisa CNAE', href: '/cnae' },
  { label: 'Calculadora de Tributos', href: '/calculadora-tributos' },
  { label: 'Pesquisa de CNPJ', href: '/cadastro' },
  { label: 'Notícias', href: '/noticias' },
];

/** Sem acento, minúsculo — mesma normalização da busca do explorer. */
function normalizar(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function nomeEmpresa(c) {
  return c?.nome_fantasia || c?.razao_social || '—';
}

/** Casa nome (contains) ou nº da pasta (165 ≡ 0165), como no explorer. */
function casaEmpresa(c, q) {
  if (normalizar(nomeEmpresa(c)).includes(q) || normalizar(c?.razao_social).includes(q)) return true;
  if (/^\d+$/.test(q)) {
    const num = String(c?.numero_empresa ?? '').replace(/\D/g, '');
    if (!num) return false;
    return (num.replace(/^0+/, '') || '0') === (q.replace(/^0+/, '') || '0');
  }
  return false;
}

export default function CommandPalette() {
  const router = useRouter();
  const [aberta, setAberta] = useState(false);
  const [q, setQ] = useState('');
  const [cartoes, setCartoes] = useState([]);
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);

  const abrir = useCallback(() => {
    setAberta(true);
    setQ('');
    setIdx(0);
  }, []);

  // ⌘K / Ctrl+K em qualquer layout; Esc fecha.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        abrir();
      } else if (e.key === 'Escape') {
        setAberta(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [abrir]);

  // Carteira do cache do hub; só busca na rede se o cache estiver vazio.
  useEffect(() => {
    if (!aberta) return;
    inputRef.current?.focus();
    const doCache = contabilService.getQuadroCache?.();
    const achatar = (quadro) => (quadro || []).flatMap((c) => c.cartoes || []).filter((c) => c.empresa_id);
    if (doCache) {
      setCartoes(achatar(doCache));
      return;
    }
    let vivo = true;
    contabilService
      .getQuadro()
      .then((quadro) => { if (vivo) setCartoes(achatar(quadro)); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [aberta]);

  const resultados = useMemo(() => {
    const termo = normalizar(q);
    const paginas = PAGINAS.filter((p) => !termo || normalizar(p.label).includes(termo))
      .slice(0, 5)
      .map((p) => ({ tipo: 'pagina', chave: p.href, titulo: p.label, href: p.href }));
    if (!termo) return paginas;
    const empresas = cartoes
      .filter((c) => casaEmpresa(c, termo))
      .slice(0, 8)
      .map((c) => ({
        tipo: 'empresa',
        chave: `emp-${c.id}`,
        titulo: nomeEmpresa(c),
        numero: c.numero_empresa || null,
        href: hubUrl({ empresa: c.empresa_id }),
      }));
    return [...empresas, ...paginas];
  }, [q, cartoes]);

  useEffect(() => { setIdx(0); }, [q]);

  const escolher = (r) => {
    if (!r) return;
    setAberta(false);
    router.push(r.href);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIdx((i) => Math.min(i + 1, resultados.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      escolher(resultados[idx]);
    }
  };

  return (
    <>
      {/* Caixa na menubar — o CSS mostra só no layout B. */}
      <button type="button" className="ci-cmdk-trigger" onClick={abrir} title="Buscar (⌘K)">
        <span aria-hidden="true">⌕</span>
        <span className="ci-cmdk-trigger__txt">Buscar em toda a plataforma</span>
        <kbd>⌘K</kbd>
      </button>

      {aberta && (
        <div className="ci-cmdk-overlay" role="dialog" aria-modal="true" aria-label="Busca global">
          <button type="button" className="ci-cmdk-scrim" aria-label="Fechar busca" onClick={() => setAberta(false)} />
          <div className="ci-cmdk-caixa">
            <input
              ref={inputRef}
              type="text"
              className="ci-cmdk-input"
              placeholder="buscar empresa por nome ou nº da pasta, ou uma página…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeyDown}
              aria-label="Termo de busca"
              autoComplete="off"
            />
            <div className="ci-cmdk-lista" role="listbox">
              {resultados.length === 0 ? (
                <p className="ci-cmdk-vazio">Nada encontrado.</p>
              ) : (
                resultados.map((r, i) => (
                  <button
                    key={r.chave}
                    type="button"
                    role="option"
                    aria-selected={i === idx}
                    className={`ci-cmdk-item${i === idx ? ' is-active' : ''}`}
                    onMouseEnter={() => setIdx(i)}
                    onClick={() => escolher(r)}
                  >
                    {r.tipo === 'empresa' && r.numero ? (
                      <span className="ci-cmdk-item__num">{r.numero}</span>
                    ) : null}
                    <span className="ci-cmdk-item__txt">{r.titulo}</span>
                    <span className="ci-cmdk-item__tipo">{r.tipo === 'empresa' ? 'empresa' : 'página'}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
