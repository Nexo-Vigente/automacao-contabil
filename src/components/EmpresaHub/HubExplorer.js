'use client';

/** Carteira agrupada por regime, contadores e status comercial. */

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import HubLoadingCentro from './HubLoadingCentro';
import { useHubCompetencia } from './HubCompetenciaContext';
import { useShellFiltroSlot, useShellSlot } from '@/components/Shell/ShellContext';

const REGIME_GRUPO = {
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  mei: 'MEI',
  pessoa_fisica: 'Pessoas físicas',
  contadores: 'Contadores',
  inativo: 'Inativos',
  inadimplente: 'Inadimplentes',
};

/** Ordem dos grupos na lista — do que mais aparece na carteira para o que menos. */
const ORDEM_GRUPO = ['simples_nacional', 'lucro_presumido', 'mei', 'lucro_real', 'pessoa_fisica', 'contadores', 'inativo', 'inadimplente'];

function nomeEmpresa(c) {
  return c?.nome_fantasia || c?.razao_social || '—';
}

function numeroEmpresa(c) {
  return String(c?.numero_empresa || '').trim() || null;
}

function nomeEmpresaComNumero(c) {
  const num = numeroEmpresa(c);
  return num ? `${num}  ${nomeEmpresa(c)}` : nomeEmpresa(c);
}

function estadoCliente(c) {
  if (c.status_cliente === 'inativo') return { tone: 'none', label: 'Cliente inativo' };
  if (c.status_cliente === 'inadimplente') return { tone: 'none', label: 'Cliente inadimplente' };
  return { tone: 'ok', label: 'Cliente ativo' };
}

function agruparPorRegime(cartoes) {
  const mapa = new Map();
  cartoes.forEach((c) => {
    const key = ['inativo', 'inadimplente'].includes(c.status_cliente) ? c.status_cliente
      : c.cps_variant === 'cps_co' ? 'contadores' : c?.regime_tributario || 'lucro_presumido';
    if (!mapa.has(key)) mapa.set(key, []);
    mapa.get(key).push(c);
  });
  const chaves = [...mapa.keys()].sort(
    (a, b) => (ORDEM_GRUPO.indexOf(a) + 1 || 99) - (ORDEM_GRUPO.indexOf(b) + 1 || 99),
  );
  return chaves.map((key) => ({ key, label: REGIME_GRUPO[key] || key, itens: mapa.get(key) }));
}

function ChevronEsq() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function ChevronDir() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function Mais() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export default function HubExplorer({
  cartoes,
  cartoesTodos,
  selectedId,
  expandido,
  onToggle,
  onSelect,
  onMover,
  regimes,
  regimeAtivo,
  contagemPorRegime,
  onTrocarRegime,
  busca,
  onBuscar,
  listRef,
  carregando,
  erro,
  onRecarregar,
  rotuloIcone,
}) {
  const competencia = useHubCompetencia();
  const slot = useShellSlot();
  const filtroSlot = useShellFiltroSlot();
  const [desktop, setDesktop] = useState(false);
  const conclusaoLabel = `Processo concluído · ${String(competencia?.mesAtivo || '').padStart(2, '0')}/${competencia?.railAno}`;

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 761px)');
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!(desktop && slot)) {
      delete document.documentElement.dataset.contextExplorer;
      return undefined;
    }
    document.documentElement.dataset.contextExplorer = '1';
    return () => { delete document.documentElement.dataset.contextExplorer; };
  }, [desktop, slot]);

  const publicar = (node) => (desktop && slot ? createPortal(node, slot) : node);
  const noMenu = Boolean(desktop && slot);
  /* ── Recolhido: só os códigos, empilhados (modo reunião) ─────────────── */
  if (!expandido && !noMenu) {
    return publicar(
      <div className="eh-explorer-wrap eh-explorer-wrap--recolhido">
        <aside className="eh-explorer eh-explorer--recolhido" aria-label="Carteira de empresas">
          <div className="eh-explorer__head">
            <button
              type="button"
              className="eh-explorer__toggle"
              onClick={onToggle}
              aria-expanded={false}
              aria-label="Mostrar carteira de empresas"
              title="Mostrar carteira"
            >
              <ChevronDir />
            </button>
          </div>
          <div className="eh-explorer__icones ui-scroll-y" role="list">
            {cartoes.map((c) => {
              const ativa = String(c.id) === String(selectedId);
              const titulo = nomeEmpresaComNumero(c);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="listitem"
                  className={`eh-explorer__icone${ativa ? ' eh-explorer__icone--ativa' : ''}`}
                  onClick={() => onSelect(c.id)}
                  title={titulo}
                  aria-label={titulo}
                  aria-current={ativa ? 'true' : undefined}
                >
                  {rotuloIcone(c)}
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    );
  }
  const grupos = agruparPorRegime(cartoes);
  /* Com filtro de regime ativo o cabeçalho de grupo é redundante — a lista
     inteira já é daquele regime. */
  const mostrarGrupos = grupos.length > 1;
  const vazioPorFiltro = !carregando && !erro && !cartoes.length && cartoesTodos.length > 0;
  const carteiraVazia = !carregando && !erro && !cartoes.length && !cartoesTodos.length;

  const filtrosNoBotao = Boolean(desktop && filtroSlot);
  const filtros = (
    <div className="eh-explorer__filtros">
      <input
        id="eh-explorer-busca"
        type="search"
        className="ui-input eh-explorer__busca"
        placeholder="Buscar"
        value={busca}
        onChange={(e) => onBuscar(e.target.value)}
        aria-label="Buscar empresa por nome ou número da pasta"
        autoComplete="off"
      />
      <select
        id="eh-regime-select"
        className="eh-explorer__regime"
        value={regimeAtivo}
        onChange={(e) => onTrocarRegime(e.target.value)}
        aria-label="Filtrar carteira por status, contadores ou regime"
      >
        {regimes.map((reg) => (
          <option key={reg.id} value={reg.id} title={reg.title || reg.label}>
            {reg.label} ({contagemPorRegime[reg.id] ?? 0})
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <>
      {filtrosNoBotao ? createPortal(filtros, filtroSlot) : null}
      {publicar(
    <div className="eh-explorer-wrap">
      <aside className="eh-explorer" aria-label="Carteira de empresas">
        <div className="eh-explorer__head">
          <span className="eh-explorer__titulo">Meus clientes</span>
          <span className="eh-explorer__count">{cartoes.length}</span>
          <span className="eh-explorer__head-push" />
          <Link
            href="/cadastro"
            className="eh-explorer__add"
            aria-label="Adicionar empresa"
            title="Adicionar empresa"
          >
            <Mais />
            <span>Adicionar empresa</span>
          </Link>
          <button
            type="button"
            className="eh-explorer__toggle"
            onClick={onToggle}
            aria-expanded
            aria-label="Ocultar carteira de empresas"
            title="Ocultar carteira (modo reunião)"
          >
            <ChevronEsq />
          </button>
        </div>

        {!filtrosNoBotao && filtros}

        <div ref={listRef} className="eh-explorer__list ui-scroll-y">
          {carregando && <HubLoadingCentro text="Carregando empresas…" compact />}

          {erro && !cartoes.length && (
            <p className="eh-msg">
              Não consegui carregar a carteira.{' '}
              <button type="button" className="eh-link-btn" onClick={onRecarregar}>
                Tentar de novo
              </button>
            </p>
          )}

          {vazioPorFiltro && <p className="eh-msg">Nenhuma empresa com este filtro.</p>}
          {carteiraVazia && (
            <div className="eh-msg eh-msg--vazio">
              <p>Nenhuma empresa na carteira.</p>
              <Link href="/cadastro" className="ui-btn-primary eh-msg__acao">
                <Mais />
                Novo cliente
              </Link>
            </div>
          )}

          {grupos.map((g) => (
            <div key={g.key}>
              {mostrarGrupos && <button type="button" className="eh-explorer__grupo" onClick={() => onTrocarRegime(g.key)}>{g.label} ({g.itens.length})</button>}
              {g.itens.map((c) => {
                const ativa = String(c.id) === String(selectedId);
                const cert = estadoCliente(c);
                const idxGlobal = cartoes.indexOf(c);
                const titulo = nomeEmpresaComNumero(c);
                return (
                  <div className="eh-emprow-wrap" key={c.id} data-rail-id={c.id}>
                    <button
                      type="button"
                      className={`eh-emprow${ativa ? ' eh-emprow--on' : ''}`}
                      onClick={() => onSelect(c.id)}
                      title={titulo}
                      aria-current={ativa ? 'true' : undefined}
                    >
                      {numeroEmpresa(c) && (
                        <span className="eh-emprow__code">{numeroEmpresa(c)}</span>
                      )}
                      <span className="eh-emprow__nome">{nomeEmpresa(c)}</span>
                      {competencia?.conclusoesPorEmpresa[c.empresa_id] && (
                        <span className="eh-emprow__concluido" title={conclusaoLabel} aria-label={conclusaoLabel}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
                        </span>
                      )}
                      <span
                        className={`eh-emprow__st eh-emprow__st--${cert.tone}`}
                        title={cert.label}
                        aria-label={cert.label}
                      />
                    </button>
                    <div className="eh-emprow__moves">
                      <button
                        type="button"
                        className="eh-emprow__move"
                        title="Mover para cima"
                        disabled={idxGlobal <= 0}
                        onClick={(e) => { e.stopPropagation(); onMover(c.id, -1); }}
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        className="eh-emprow__move"
                        title="Mover para baixo"
                        disabled={idxGlobal < 0 || idxGlobal === cartoes.length - 1}
                        onClick={(e) => { e.stopPropagation(); onMover(c.id, 1); }}
                      >
                        ▼
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </aside>
    </div>
      )}
    </>
  );
}
