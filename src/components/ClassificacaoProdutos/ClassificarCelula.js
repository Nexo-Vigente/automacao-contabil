'use client';

import { useEffect, useRef, useState } from 'react';
import { classifFetch } from './classifApi';
import { campoTemCatalogo, opcoesDoCampo } from './campoOpcoes';

function digitosNcm(v) {
  return String(v || '')
    .replace(/\D/g, '')
    .slice(0, 8);
}

function digitosCest(v) {
  return String(v || '').replace(/\D/g, '').slice(0, 7);
}

function opcoesComSugestao(campo, sugestao) {
  const base = opcoesDoCampo(campo);
  if (!sugestao || sugestao.tipo === 'ncm') return base;
  const extras = [];
  if (sugestao.valor) {
    extras.push({
      valor: sugestao.valor,
      rotulo: sugestao.fmt,
      label: `Aceitar sugestão · casou por ${sugestao.por.join(', ') || '—'}`,
      sugestao: true,
    });
  }
  for (const c of sugestao.candidatos || []) {
    const valor = String(c.valor || '');
    if (!valor || valor === sugestao.valor) continue;
    extras.push({
      valor,
      rotulo: c.fmt || valor,
      label: `${String(c.descricao || '').slice(0, 110)}`,
      sugestao: true,
    });
  }
  if (!extras.length) return base;
  return [...extras, ...(base || [])];
}

function endpointCatalogo(campo) {
  if (campo === 'ncm') return '/ncm-base';
  if (campo === 'cest') return '/cest-base';
  if (campo === 'cBenef') return '/cbenef-base';
  return null;
}

function placeholderBusca(campo) {
  if (campo === 'ncm') return 'Código ou descrição…';
  if (campo === 'cest') return 'CEST, segmento ou descrição…';
  if (campo === 'cBenef') return 'Código SP… ou texto do benefício…';
  return 'Filtrar…';
}

function rotuloLimpar(campo) {
  if (campo === 'ncm') return { strong: 'Sem NCM', span: 'Limpar / desfazer classificação' };
  if (campo === 'cest') return { strong: 'Sem CEST', span: 'Limpar' };
  if (campo === 'cBenef') return { strong: 'Sem cBenef', span: 'Limpar' };
  return { strong: '(vazio)', span: 'Limpar' };
}

/**
 * Célula editável. NCM / CEST / cBenef: busca no catálogo oficial.
 * Demais campos: lista expandida no ▾ (motor não muda).
 */
export default function CelulaEditavel({
  valor,
  marcado,
  misto,
  disabled,
  title,
  campo,
  sugestao,
  onSalvar,
}) {
  const [editando, setEditando] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [menuPos, setMenuPos] = useState(null);
  const [draft, setDraft] = useState(valor);
  const [busca, setBusca] = useState('');
  const [baseRows, setBaseRows] = useState([]);
  const [baseLoading, setBaseLoading] = useState(false);
  const inputRef = useRef(null);
  const buscaRef = useRef(null);
  const wrapRef = useRef(null);
  const debounceRef = useRef(null);
  const ehNcm = campo === 'ncm';
  const ehCatalogo = campoTemCatalogo(campo);
  const opcoes = opcoesComSugestao(campo, sugestao);
  const temMenu = Boolean(opcoes?.length) || ehCatalogo;

  const sugerindoCest = !!(sugestao?.tipo === 'cest' && sugestao.valor && !valor && !misto);
  const ncmVazio = !!(ehNcm && !misto && !valor);
  const candidatosCest = (opcoes || []).filter((o) => o.sugestao);

  const opcoesEstaticas = (opcoes || []).filter((o) => !o.sugestao);
  const buscaNorm = busca.trim().toLowerCase();
  const opcoesFiltradas = !ehCatalogo && buscaNorm
    ? opcoesEstaticas.filter((o) => {
      const v = String(o.valor || '').toLowerCase();
      const l = String(o.label || '').toLowerCase();
      const r = String(o.rotulo || '').toLowerCase();
      return v.includes(buscaNorm) || l.includes(buscaNorm) || r.includes(buscaNorm);
    })
    : opcoesEstaticas;

  useEffect(() => {
    if (!editando) setDraft(valor);
  }, [valor, editando]);

  useEffect(() => {
    if (editando && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editando]);

  useEffect(() => {
    if (!menuAberto) return undefined;
    function fora(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setMenuAberto(false);
      }
    }
    function reposicionar() {
      if (!wrapRef.current) return;
      const r = wrapRef.current.getBoundingClientRect();
      setMenuPos({
        top: r.bottom + 2,
        left: Math.min(r.left, window.innerWidth - 420),
        minWidth: Math.max(r.width, 320),
        maxWidth: 420,
      });
    }
    reposicionar();
    document.addEventListener('mousedown', fora);
    window.addEventListener('scroll', reposicionar, true);
    window.addEventListener('resize', reposicionar);
    return () => {
      document.removeEventListener('mousedown', fora);
      window.removeEventListener('scroll', reposicionar, true);
      window.removeEventListener('resize', reposicionar);
    };
  }, [menuAberto]);

  async function carregarBase(termo) {
    const ep = endpointCatalogo(campo);
    if (!ep) return;
    setBaseLoading(true);
    try {
      const qs = new URLSearchParams();
      if (termo) qs.set('q', termo);
      qs.set('limit', campo === 'ncm' ? '20' : '40');
      const res = await classifFetch(`${ep}?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setBaseRows(Array.isArray(data.rows) ? data.rows : []);
    } catch (_) {
      setBaseRows([]);
    } finally {
      setBaseLoading(false);
    }
  }

  useEffect(() => {
    if (!menuAberto) return undefined;
    setBusca('');
    setBaseRows([]);
    if (ehCatalogo) {
      // NCM: começa vazio. CEST/cBenef: carrega primeiras opções.
      if (campo === 'ncm') {
        const t = setTimeout(() => buscaRef.current?.focus(), 30);
        return () => clearTimeout(t);
      }
      carregarBase('');
      const t = setTimeout(() => buscaRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => buscaRef.current?.focus(), 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuAberto, campo, ehCatalogo]);

  function onChangeBusca(valorBusca) {
    setBusca(valorBusca);
    if (!ehCatalogo) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => carregarBase(valorBusca.trim()), 250);
  }

  async function commit() {
    setEditando(false);
    const next = String(draft ?? '').trim();
    const prev = String(valor ?? '').trim();
    if (next === prev && !misto) return;
    if (misto && next === '') return;
    await onSalvar(next);
  }

  async function escolher(opcaoValor) {
    setMenuAberto(false);
    setEditando(false);
    setDraft(opcaoValor);
    const prev = String(valor ?? '').trim();
    const next = String(opcaoValor ?? '').trim();
    if (next === prev && !misto) return;
    await onSalvar(next);
  }

  function abrirMenu(e) {
    e.stopPropagation();
    if (wrapRef.current) {
      const r = wrapRef.current.getBoundingClientRect();
      setMenuPos({
        top: r.bottom + 2,
        left: Math.min(r.left, window.innerWidth - 420),
        minWidth: Math.max(r.width, 320),
        maxWidth: 420,
      });
    }
    setMenuAberto((v) => !v);
  }

  function valorAtivoCatalogo(row) {
    if (ehNcm) return digitosNcm(valor) === digitosNcm(row.codigo);
    if (campo === 'cest') {
      return digitosCest(valor) === digitosCest(row.codigo || row.fmt);
    }
    if (campo === 'cBenef') {
      return String(valor || '').trim().toUpperCase() === String(row.codigo || row.fmt || '').trim().toUpperCase();
    }
    return false;
  }

  function escolherCatalogo(row) {
    if (ehNcm) {
      escolher(row.ncmFmt || row.fmt || row.codigo);
      return;
    }
    if (campo === 'cest') {
      escolher(row.fmt || row.codigo);
      return;
    }
    escolher(row.codigo || row.fmt);
  }

  const texto = misto ? 'vários' : valor === null || valor === undefined || valor === '' ? '—' : valor;
  const limpar = rotuloLimpar(campo);
  const mostraBusca = temMenu; // filtro local ou catálogo

  return (
    <div className={`classificar__combo${menuAberto ? ' is-open' : ''}`} ref={wrapRef}>
      <div className="classificar__combo-row">
        {editando ? (
          <input
            ref={inputRef}
            className="classificar__cell-input"
            value={draft}
            disabled={disabled}
            placeholder={misto ? 'vários…' : (ehNcm ? 'Digite o NCM…' : undefined)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (menuAberto) return;
              commit();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setMenuAberto(false);
                e.currentTarget.blur();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setDraft(valor);
                setEditando(false);
                setMenuAberto(false);
              }
              if (e.key === 'ArrowDown' && temMenu) {
                e.preventDefault();
                abrirMenu(e);
              }
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <button
            type="button"
            className={`classificar__cell-btn${marcado ? ' classificar__cell-btn--manual' : ''}${misto ? ' classificar__cell-btn--misto' : ''}${sugerindoCest ? ' classificar__cell-btn--sugerido' : ''}${ncmVazio ? ' classificar__cell-btn--classificar' : ''}`}
            title={
              ncmVazio
                ? '▾ para escolher NCM na base'
                : (sugerindoCest
                  ? `Sugestão CEST ${sugestao.fmt || ''} — escolha no ▾`
                  : (title || 'Clique para digitar · ▾ para opções'))
            }
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              if (ehCatalogo) {
                abrirMenu(e);
                return;
              }
              setEditando(true);
              setMenuAberto(false);
            }}
          >
            {sugerindoCest ? (
              <span className="classificar__sug">
                <span className="classificar__sug-tag">sug</span>
                <span className="classificar__sug-valor">{sugestao.fmt}</span>
              </span>
            ) : ncmVazio ? (
              <span className="classificar__classificar">classificar</span>
            ) : (
              texto
            )}
          </button>
        )}
        {temMenu ? (
          <button
            type="button"
            className="classificar__cell-arrow"
            title="Opções"
            disabled={disabled}
            aria-haspopup="listbox"
            aria-expanded={menuAberto}
            onMouseDown={(e) => e.preventDefault()}
            onClick={abrirMenu}
          >
            ▾
          </button>
        ) : null}
      </div>
      {menuAberto && temMenu && menuPos ? (
        <div
          className={`classificar__cell-menu${ehCatalogo ? ' classificar__cell-menu--ncm' : ''}`}
          style={{
            top: menuPos.top,
            left: menuPos.left,
            minWidth: menuPos.minWidth,
            maxWidth: menuPos.maxWidth || 300,
          }}
        >
          {mostraBusca ? (
            <div className="classificar__menu-busca">
              <input
                ref={buscaRef}
                className="classificar__menu-busca-input"
                type="search"
                placeholder={placeholderBusca(campo)}
                value={busca}
                onChange={(e) => onChangeBusca(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setMenuAberto(false);
                  }
                }}
              />
            </div>
          ) : null}
          <ul className="classificar__cell-menu-list ui-scroll-y" role="listbox">
            {ehCatalogo ? (
              <li>
                <button
                  type="button"
                  className="classificar__cell-menu-item classificar__cell-menu-item--limpar"
                  role="option"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    escolher('');
                  }}
                >
                  <strong>{limpar.strong}</strong>
                  <span>{limpar.span}</span>
                </button>
              </li>
            ) : null}
            {!ehNcm
              ? candidatosCest.map((op) => {
                const ativo = String(valor ?? '').trim() === String(op.valor).trim();
                return (
                  <li key={`sug-${op.valor}-${op.label}`}>
                    <button
                      type="button"
                      className={`classificar__cell-menu-item${ativo ? ' is-active' : ''} classificar__cell-menu-item--sug`}
                      role="option"
                      aria-selected={ativo}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        escolher(op.valor);
                      }}
                    >
                      <strong>{op.rotulo || op.valor}</strong>
                      {op.label ? <span>{op.label}</span> : null}
                    </button>
                  </li>
                );
              })
              : null}
            {ehCatalogo ? (
              <li className="classificar__menu-hr" aria-hidden>
                <hr />
              </li>
            ) : null}
            {ehCatalogo && baseLoading && !baseRows.length ? (
              <li className="classificar__menu-vazio">Buscando…</li>
            ) : null}
            {ehCatalogo && !baseLoading && !baseRows.length ? (
              <li className="classificar__menu-vazio">
                {campo === 'ncm' ? 'Nenhum NCM — tente outro termo' : 'Nenhum resultado — tente outro termo'}
              </li>
            ) : null}
            {ehCatalogo
              ? baseRows.map((r) => {
                const fmt = r.ncmFmt || r.fmt || r.codigo;
                const ativo = valorAtivoCatalogo(r);
                return (
                  <li key={`base-${r.codigo}-${fmt}`}>
                    <button
                      type="button"
                      className={`classificar__cell-menu-item${ativo ? ' is-active' : ''}`}
                      role="option"
                      aria-selected={ativo}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        escolherCatalogo(r);
                      }}
                    >
                      <strong>{fmt}</strong>
                      <span>{r.descricao}</span>
                    </button>
                  </li>
                );
              })
              : opcoesFiltradas.map((op) => {
                const ativo = String(valor ?? '').trim() === String(op.valor).trim();
                return (
                  <li key={`${op.valor}-${op.label}`}>
                    <button
                      type="button"
                      className={`classificar__cell-menu-item${ativo ? ' is-active' : ''}`}
                      role="option"
                      aria-selected={ativo}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        escolher(op.valor);
                      }}
                    >
                      <strong>{op.valor === '' ? '(vazio)' : op.rotulo || op.valor}</strong>
                      {op.label ? <span>{op.label}</span> : null}
                    </button>
                  </li>
                );
              })}
            {!ehCatalogo && buscaNorm && !opcoesFiltradas.length ? (
              <li className="classificar__menu-vazio">Nenhuma opção — digite na célula se precisar</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
