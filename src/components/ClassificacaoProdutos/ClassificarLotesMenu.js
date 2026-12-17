'use client';

import { useEffect, useRef, useState } from 'react';
import { classifFetch } from './classifApi';
import ClassificarAvisoModal from './ClassificarAvisoModal';

function fmtData(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  } catch (_) {
    return '';
  }
}

function nomeLote(lote) {
  const titulo = String(lote?.titulo || '').trim();
  if (titulo) return titulo;
  const arq = String(lote?.nomeArquivo || '').trim();
  if (arq) return arq;
  return `Planilha #${lote?.id || '?'}`;
}

/**
 * ▾ Planilhas da empresa — trocar / excluir (modal próprio, sem confirm do browser).
 */
export default function ClassificarLotesMenu({
  lotes,
  loteIdAtual,
  onSelecionar,
  onExcluir,
  disabled,
}) {
  const [aberto, setAberto] = useState(false);
  const [excluindoId, setExcluindoId] = useState(null);
  const [loteExcluir, setLoteExcluir] = useState(null);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!aberto) return undefined;
    function fora(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setAberto(false);
    }
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  function pedirExcluir(lote, e) {
    e.stopPropagation();
    e.preventDefault();
    setAberto(false);
    setLoteExcluir(lote);
  }

  async function confirmarExcluir() {
    if (!loteExcluir) return;
    setExcluindoId(loteExcluir.id);
    try {
      await onExcluir?.(loteExcluir);
      setLoteExcluir(null);
    } finally {
      setExcluindoId(null);
    }
  }

  return (
    <>
      <div className={`cp-lotes${aberto ? ' is-open' : ''}`} ref={wrapRef}>
        <button
          type="button"
          className="ui-btn-ghost cp-lotes__btn"
          disabled={disabled || !lotes.length}
          aria-haspopup="listbox"
          aria-expanded={aberto}
          title="Planilhas salvas desta empresa"
          onClick={() => setAberto((v) => !v)}
        >
          Planilhas ▾
          {lotes.length > 1 ? (
            <span className="cp-lotes__badge">{lotes.length}</span>
          ) : null}
        </button>
        {aberto ? (
          <ul className="cp-lotes__menu ui-scroll-y" role="listbox">
            {!lotes.length ? (
              <li className="cp-lotes__vazio">Nenhuma planilha salva</li>
            ) : (
              lotes.map((lote) => {
                const ativo = lote.id === loteIdAtual;
                const nome = nomeLote(lote);
                const semTitulo = !String(lote.titulo || '').trim();
                return (
                  <li key={lote.id} className={ativo ? 'is-active' : ''}>
                    <button
                      type="button"
                      className="cp-lotes__item"
                      role="option"
                      aria-selected={ativo}
                      onClick={() => {
                        onSelecionar?.(lote);
                        setAberto(false);
                      }}
                    >
                      <strong>
                        {nome}
                        {semTitulo ? <em className="cp-lotes__sem-nome"> · sem nome</em> : null}
                      </strong>
                      <span>
                        {lote.total != null ? `${lote.total} produtos` : ''}
                        {lote.criadoEm ? ` · ${fmtData(lote.criadoEm)}` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="cp-lotes__excluir"
                      title="Excluir planilha"
                      disabled={excluindoId === lote.id}
                      onClick={(e) => pedirExcluir(lote, e)}
                    >
                      {excluindoId === lote.id ? '…' : '✕'}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        ) : null}
      </div>

      <ClassificarAvisoModal
        aberto={Boolean(loteExcluir)}
        titulo="Excluir planilha?"
        confirmarLabel={excluindoId ? 'Excluindo…' : 'Excluir'}
        cancelarLabel="Cancelar"
        onCancelar={() => {
          if (excluindoId) return;
          setLoteExcluir(null);
        }}
        onConfirmar={() => {
          if (excluindoId) return;
          confirmarExcluir();
        }}
      >
        <p className="cp-modal__lead">
          Excluir <strong>{loteExcluir ? nomeLote(loteExcluir) : ''}</strong>?
        </p>
        <p className="cp-modal__sub">
          Isso apaga a classificação salva. Não dá para desfazer.
        </p>
        {loteExcluir?.nomeArquivo ? (
          <p className="cp-modal__sub">Arquivo: {loteExcluir.nomeArquivo}</p>
        ) : null}
      </ClassificarAvisoModal>
    </>
  );
}

export async function salvarTituloLote(loteId, titulo) {
  const res = await classifFetch(`/${loteId}/titulo`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ titulo }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data.lote;
}

export async function excluirLoteApi(loteId) {
  const res = await classifFetch(`/${loteId}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
