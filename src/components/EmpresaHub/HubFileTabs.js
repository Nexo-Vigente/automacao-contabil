'use client';

/**
 * ABAS DE EMPRESAS ABERTAS (#920).
 *
 * NÃO são abas de módulo. Os módulos continuam nos chips da faixa ②, em
 * TODOS os layouts — perder Configuração/Simples/Contabilidade a um clique
 * foi o que quebrou a tela na primeira versão. Esta faixa responde outra
 * pergunta: «em quais empresas eu estou trabalhando agora».
 *
 * Uma aba por empresa visitada, com o nº da pasta em mono. Clicar troca a
 * empresa; ✕ fecha. O «+» abre a carteira.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

/** Sem acento, minúsculo — mesma normalização da busca do explorer. */
function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export default function HubFileTabs({
  empresas,
  cartaoAtivoId,
  onAtivar,
  onFechar,
  carteira,
  modulos,
  moduloAtivo,
  onEscolher,
}) {
  const [fechando, setFechando] = useState(null);
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const [modulo, setModulo] = useState(moduloAtivo);
  const popRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => { setModulo(moduloAtivo); }, [moduloAtivo]);

  useEffect(() => {
    if (!aberto) return undefined;
    setBusca('');
    inputRef.current?.focus();
    const fora = (e) => { if (popRef.current && !popRef.current.contains(e.target)) setAberto(false); };
    const esc = (e) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [aberto]);

  /* Lista curta de propósito: 8 itens visíveis, o resto rola. Um dropdown
     com 265 empresas de altura não é escolha, é parede. */
  const achados = useMemo(() => {
    const q = normalizar(busca);
    const base = carteira || [];
    if (!q) return base.slice(0, 40);
    return base
      .filter((c) => {
        if (normalizar(c.nome_fantasia).includes(q) || normalizar(c.razao_social).includes(q)) return true;
        const n = String(c.numero_empresa || '').replace(/\D/g, '');
        return n && (n.replace(/^0+/, '') || '0') === (q.replace(/^0+/, '') || '0');
      })
      .slice(0, 40);
  }, [busca, carteira]);

  if (!empresas.length) return <div className="eh-filetabs" aria-hidden="true" />;

  return (
    <div className="eh-filetabs" role="tablist" aria-label="Empresas abertas">
      <div className="eh-filetabs__lista">
      {empresas.map((e) => {
        const ativa = String(e.cartaoId) === String(cartaoAtivoId);
        return (
          <div
            key={e.cartaoId}
            className={`eh-filetab${ativa ? ' eh-filetab--on' : ''}${fechando === e.cartaoId ? ' eh-filetab--saindo' : ''}`}
            role="tab"
            aria-selected={ativa}
          >
            <button
              type="button"
              className="eh-filetab__label"
              onClick={() => onAtivar(e.cartaoId)}
              title={e.titulo}
            >
              {e.numero ? <span className="eh-filetab__emp">{e.numero}</span> : null}
              {e.nome}
            </button>
            <button
              type="button"
              className="eh-filetab__x"
              aria-label={`Fechar ${e.nome}`}
              title="Fechar empresa"
              onClick={(ev) => {
                ev.stopPropagation();
                setFechando(e.cartaoId);
                onFechar(e.cartaoId);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
      </div>

      <div className="eh-filetabs__add-wrap" ref={popRef}>
        <button
          type="button"
          className="eh-filetabs__add"
          aria-label="Abrir empresa"
          aria-expanded={aberto}
          aria-haspopup="menu"
          title="Abrir empresa"
          onClick={() => setAberto((v) => !v)}
        >
          +
        </button>

        {aberto && (
          <div className="eh-abrir" role="menu">
            <input
              ref={inputRef}
              type="search"
              className="ui-input eh-abrir__busca"
              placeholder="buscar empresa…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              aria-label="Buscar empresa"
              autoComplete="off"
            />

            <div className="eh-abrir__lista ui-scroll-y">
              {achados.length === 0 ? (
                <p className="eh-abrir__vazio">Nenhuma empresa.</p>
              ) : (
                achados.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitem"
                    className="eh-abrir__item"
                    onClick={() => {
                      setAberto(false);
                      onEscolher(c.id, modulo);
                    }}
                  >
                    <span className="eh-abrir__num">{c.numero_empresa || '—'}</span>
                    <span className="eh-abrir__nome">{c.nome_fantasia || c.razao_social || '—'}</span>
                  </button>
                ))
              )}
            </div>

            <div className="eh-abrir__rodape">
              <span className="eh-abrir__rot">abrir em</span>
              <select
                className="eh-abrir__modulo"
                value={modulo}
                onChange={(e) => setModulo(e.target.value)}
                aria-label="Módulo em que a empresa abre"
              >
                {(modulos || []).map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
