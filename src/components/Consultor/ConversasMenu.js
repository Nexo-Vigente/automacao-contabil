'use client';

/**
 * ConversasMenu — menu de conversas no HEADER (dropdown), estilo Claude Code.
 *
 * O quê: um botão compacto que mostra a conversa atual e abre um dropdown com a
 *        lista — trocar (clique), renomear (lápis / duplo-clique), apagar (lixeira)
 *        e "Nova conversa". Fica no header pra não ocupar a tela com um sidebar.
 * Estado vem do pai (Consultor.js); aqui é só apresentação + eventos.
 */

import { useState } from 'react';
import { IconeNova, IconeConversa, IconeLapis, IconeLixeira, IconeSeta } from './icones';

export default function ConversasMenu({ conversas, ativaId, onNova, onAbrir, onRenomear, onApagar }) {
  const [aberto, setAberto] = useState(false);
  const [editando, setEditando] = useState(null);
  const [rascunho, setRascunho] = useState('');
  const [busca, setBusca] = useState('');

  const lista = [...(conversas || [])].sort((a, b) => (b.atualizadoEm || 0) - (a.atualizadoEm || 0));
  const ativa = (conversas || []).find((c) => c.id === ativaId);
  const q = busca.trim().toLocaleLowerCase('pt-BR');
  const filtradas = q ? lista.filter((c) => String(c.titulo || '').toLocaleLowerCase('pt-BR').includes(q)) : lista;

  function dataCurta(valor) {
    const d = new Date(valor || 0);
    if (!Number.isFinite(d.getTime()) || d.getTime() <= 0) return '';
    const hoje = new Date();
    if (d.toDateString() === hoje.toDateString()) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
  }

  function fechar() { setAberto(false); confirmarRename(); }
  function iniciarRename(c) { setEditando(c.id); setRascunho(c.titulo || ''); }
  function confirmarRename() {
    if (editando) onRenomear(editando, rascunho);
    setEditando(null); setRascunho('');
  }

  return (
    <div className="cons-menu">
      <button type="button" className="cons-menu__trigger" onClick={() => setAberto((v) => !v)} title="Trocar conversa">
        <IconeConversa size={15} />
        <span className="cons-menu__trigger-texto">
          <strong className="cons-menu__atual">{ativa?.titulo || 'Conversa sem título'}</strong>
          <small>{lista.length} {lista.length === 1 ? 'conversa' : 'conversas'}</small>
        </span>
        <IconeSeta size={13} />
      </button>

      {aberto && (
        <>
          <div className="cons-menu__backdrop" onClick={fechar} />
          <div className="cons-menu__pop">
            <div className="cons-menu__topo">
              <div><strong>Conversas</strong><span>Histórico do consultor</span></div>
              <button type="button" className="cons-menu__nova" onClick={() => { onNova(); setAberto(false); }}>
                <IconeNova size={15} /> Nova
              </button>
            </div>
            <div className="cons-menu__busca-wrap">
              <input type="search" className="cons-menu__busca" placeholder="Buscar conversa…" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus />
            </div>

            <div className="cons-menu__lista ui-scroll-y">
              {filtradas.length === 0 && <p className="cons-menu__vazio">{busca ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa.'}</p>}

              {filtradas.map((c) => (
                <div
                  key={c.id}
                  className={`cons-menu__item ${c.id === ativaId ? 'cons-menu__item--ativo' : ''}`}
                  onClick={() => { if (editando !== c.id) { onAbrir(c.id); setAberto(false); } }}
                >
                  <span className="cons-menu__item-icone"><IconeConversa size={14} /></span>

                  {editando === c.id ? (
                    <input
                      autoFocus
                      className="cons-menu__edit"
                      value={rascunho}
                      onChange={(e) => setRascunho(e.target.value)}
                      onBlur={confirmarRename}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); confirmarRename(); }
                        if (e.key === 'Escape') { setEditando(null); setRascunho(''); }
                      }}
                    />
                  ) : (
                    <span className="cons-menu__item-texto" onDoubleClick={(e) => { e.stopPropagation(); iniciarRename(c); }}>
                      <strong className="cons-menu__nome">{c.titulo || 'Sem título'}</strong>
                      <small>{c.id === ativaId ? 'Conversa atual' : dataCurta(c.atualizadoEm)}</small>
                    </span>
                  )}

                  <span className="cons-menu__acoes">
                    <button type="button" className="cons-menu__acao" title="Renomear" aria-label="Renomear" onClick={(e) => { e.stopPropagation(); iniciarRename(c); }}>
                      <IconeLapis size={13} />
                    </button>
                    <button type="button" className="cons-menu__acao cons-menu__acao--perigo" title="Apagar" aria-label="Apagar" onClick={(e) => { e.stopPropagation(); onApagar(c.id); }}>
                      <IconeLixeira size={13} />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
