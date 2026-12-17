'use client';

import { useState } from 'react';
import { classifFetch } from './classifApi';
import ClassificarAvisoModal, {
  AvisoResponsabilidadeConteudo,
  IconAlertaOutline,
} from './ClassificarAvisoModal';
import './Classificar.css';

/**
 * @param {{
 *   empresaId: number,
 *   loteAnterior?: { id: number, nomeArquivo?: string, total?: number } | null,
 *   onContinuarLote?: () => void,
 *   onLoteCriado?: (id:number)=>void,
 * }} props
 */
export default function ClassificarUpload({
  empresaId,
  loteAnterior,
  onContinuarLote,
  onLoteCriado,
}) {
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Se já tem lote salvo, não força o aviso de novo — só no upload novo
  const [avisoAberto, setAvisoAberto] = useState(!loteAnterior?.id);

  async function enviar(arquivo) {
    if (!arquivo) return;
    if (!empresaId) {
      setError('Selecione uma empresa no hub antes de enviar a planilha.');
      return;
    }
    if (avisoAberto) return;
    setBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('arquivo', arquivo);
      fd.append('empresa_id', String(empresaId));
      const res = await classifFetch(`/upload?empresa_id=${empresaId}`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onLoteCriado?.(data.id);
    } catch (e) {
      setError(e.message || 'Falha no upload');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="classificar classificar--upload">
      <header className="hub-module-head cp-hub-head">
        <div className="cp-hub-head__info">
          <span className="cp-hub-head__label">Classificação de Produtos</span>
          <span className="cp-hub-head__meta">
            Planilha do cliente → prévia por NCM → Classificar automático
          </span>
        </div>
        <div className="hub-module-head__actions cp-hub-head__actions">
          <button
            type="button"
            className="ui-btn-ghost cp-hub-head__aviso-btn"
            onClick={() => setAvisoAberto(true)}
            title="Responsabilidade e limites do módulo"
          >
            <IconAlertaOutline size={14} />
            Aviso
          </button>
        </div>
      </header>

      {loteAnterior?.id ? (
        <div className="classificar__continuar" style={{ padding: '0 1.25rem 0.75rem' }}>
          <p className="classificar__meta" style={{ marginBottom: '0.5rem' }}>
            Planilha salva nesta empresa
            {loteAnterior.nomeArquivo ? `: ${loteAnterior.nomeArquivo}` : ''}
            {loteAnterior.total != null ? ` · ${loteAnterior.total} linhas` : ''}
          </p>
          <button
            type="button"
            className="ui-btn-primary"
            onClick={() => onContinuarLote?.()}
          >
            Continuar classificação
          </button>
        </div>
      ) : null}

      <div
        className={`classificar__drop${dragging ? ' classificar__drop--active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!avisoAberto) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (avisoAberto) return;
          const f = e.dataTransfer.files?.[0];
          if (f) {
            setFile(f);
            enviar(f);
          }
        }}
      >
        <p className="classificar__drop-title">
          {loteAnterior?.id ? 'Ou envie outra planilha' : 'Arraste .xlsx / .xls / .csv aqui'}
        </p>
        <label className={`ui-btn-primary classificar__file-btn${avisoAberto || busy ? ' is-disabled' : ''}`}>
          {busy ? 'Abrindo…' : 'Escolher arquivo'}
          <input
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            disabled={busy || avisoAberto}
            onChange={(e) => {
              const f = e.target.files?.[0];
              setFile(f || null);
              if (f) enviar(f);
            }}
          />
        </label>
        {file && !busy ? <p className="classificar__meta">{file.name}</p> : null}
        {error ? <p className="classificar__error">{error}</p> : null}
      </div>

      <ClassificarAvisoModal
        aberto={avisoAberto}
        titulo="Leia antes de classificar"
        confirmarLabel="Entendi — continuar"
        onConfirmar={() => setAvisoAberto(false)}
      >
        <AvisoResponsabilidadeConteudo />
      </ClassificarAvisoModal>
    </div>
  );
}
