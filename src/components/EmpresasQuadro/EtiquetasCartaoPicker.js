'use client';

/**
 * Criar e vincular etiquetas a um cartão do quadro (empresa ou livre).
 */
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import contabilService from '@/services/contabilService';
import { useAppAlert } from '@/hooks/useAppAlert';
import '@/components/EmpresaCardDetail/EmpresaCardDetail.css';

const CORES_ETIQUETA = ['verde', 'amarelo', 'roxo', 'vermelho', 'rosa', 'azul', 'cinza'];

export default function EtiquetasCartaoPicker({
  cartaoId,
  etiquetasManuais = [],
  onEtiquetasChange,
  variant = 'default',
  className = '',
}) {
  const { showAlert, AlertDialog } = useAppAlert();
  const [aberto, setAberto] = useState(false);
  const [etiquetasUser, setEtiquetasUser] = useState([]);
  const [criando, setCriando] = useState(false);
  const [novoNome, setNovoNome] = useState('');
  const [novaCor, setNovaCor] = useState('roxo');
  const [salvando, setSalvando] = useState(false);
  const [etiquetaParaExcluir, setEtiquetaParaExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const [dropdownPos, setDropdownPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!aberto) return;
    contabilService.getEtiquetas()
      .then((list) => setEtiquetasUser(Array.isArray(list) ? list : []))
      .catch(() => setEtiquetasUser([]));
  }, [aberto]);

  useEffect(() => {
    function fora(e) {
      const inWrap = wrapRef.current?.contains(e.target);
      const inDrop = e.target.closest?.('.ecd-etiquetas-dropdown');
      if (!inWrap && !inDrop) setAberto(false);
    }
    if (aberto) {
      document.addEventListener('mousedown', fora);
      return () => document.removeEventListener('mousedown', fora);
    }
  }, [aberto]);

  function abrirDropdown() {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setDropdownPos({ top: r.bottom + 6, left: Math.min(r.left, window.innerWidth - 280) });
    }
    setAberto((o) => !o);
  }

  async function toggleEtiqueta(et, jaAdicionada) {
    try {
      if (jaAdicionada) {
        await contabilService.removerEtiquetaCartao(cartaoId, et.id);
        onEtiquetasChange?.(etiquetasManuais.filter((x) => x.id !== et.id));
      } else {
        await contabilService.adicionarEtiquetaCartao(cartaoId, et.id);
        onEtiquetasChange?.([...etiquetasManuais, et]);
      }
    } catch (err) {
      showAlert(err.message || 'Erro ao alterar etiqueta.');
    }
  }

  async function handleCriar() {
    const nome = novoNome.trim();
    if (!nome || salvando) return;
    setSalvando(true);
    try {
      const et = await contabilService.criarEtiqueta(nome, novaCor);
      setEtiquetasUser((prev) => [...prev, et]);
      await contabilService.adicionarEtiquetaCartao(cartaoId, et.id);
      onEtiquetasChange?.([...etiquetasManuais, et]);
      setNovoNome('');
      setCriando(false);
    } catch (err) {
      showAlert(err.message || 'Erro ao criar etiqueta.');
    } finally {
      setSalvando(false);
    }
  }

  async function confirmarExcluir() {
    if (!etiquetaParaExcluir || excluindo) return;
    setExcluindo(true);
    try {
      await contabilService.excluirEtiqueta(etiquetaParaExcluir.id);
      setEtiquetasUser((prev) => prev.filter((x) => x.id !== etiquetaParaExcluir.id));
      onEtiquetasChange?.(etiquetasManuais.filter((x) => x.id !== etiquetaParaExcluir.id));
      setEtiquetaParaExcluir(null);
    } catch (err) {
      showAlert(err.message || 'Erro ao excluir etiqueta.');
    } finally {
      setExcluindo(false);
    }
  }

  const dropdown = aberto ? (
    <div
      className="empresa-card-detail__dropdown ecd-etiquetas-dropdown"
      style={variant === 'compact' ? { position: 'fixed', top: dropdownPos.top, left: dropdownPos.left, zIndex: 10050 } : undefined}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="empresa-card-detail__dropdown-section">
        <button
          type="button"
          className="empresa-card-detail__dropdown-item"
          onClick={() => setCriando(true)}
        >
          + Criar etiqueta
        </button>
      </div>
      {criando && (
        <div className="empresa-card-detail__dropdown-criar">
          <input
            type="text"
            placeholder="Nome da etiqueta"
            value={novoNome}
            onChange={(e) => setNovoNome(e.target.value)}
            className="empresa-card-detail__input-etiqueta"
            autoFocus
          />
          <div className="empresa-card-detail__cores">
            {CORES_ETIQUETA.map((c) => (
              <button
                key={c}
                type="button"
                className={`empresa-card-detail__cor-btn empresa-card-detail__cor-btn--${c} ${novaCor === c ? 'empresa-card-detail__cor-btn--ativo' : ''}`}
                onClick={() => setNovaCor(c)}
                title={c}
              />
            ))}
          </div>
          <div className="empresa-card-detail__dropdown-criar-actions">
            <button type="button" className="empresa-card-detail__btn-cancelar" onClick={() => { setCriando(false); setNovoNome(''); }}>Cancelar</button>
            <button type="button" className="empresa-card-detail__btn-salvar" onClick={handleCriar} disabled={!novoNome.trim() || salvando}>
              {salvando ? 'Salvando...' : 'Criar'}
            </button>
          </div>
        </div>
      )}
      <div className="empresa-card-detail__dropdown-section">
        <span className="empresa-card-detail__dropdown-label">Etiquetas</span>
        {etiquetasUser.length === 0 && !criando ? (
          <p className="empresa-card-detail__dropdown-vazio">Nenhuma etiqueta. Crie uma acima.</p>
        ) : (
          etiquetasUser.map((et) => {
            const jaAdicionada = etiquetasManuais.some((ec) => ec.id === et.id);
            return (
              <div
                key={et.id}
                className={`empresa-card-detail__dropdown-item empresa-card-detail__dropdown-item--etiqueta ${jaAdicionada ? 'empresa-card-detail__dropdown-item--ativa' : ''}`}
              >
                <button
                  type="button"
                  className="empresa-card-detail__etiqueta-toggle"
                  onClick={() => toggleEtiqueta(et, jaAdicionada)}
                >
                  <span className={`empresa-card-detail__chip-mini empresa-card-detail__chip-mini--${et.cor || 'cinza'}`} />
                  <span>{et.nome}</span>
                  {jaAdicionada && <span className="empresa-card-detail__check">✓</span>}
                </button>
                <button
                  type="button"
                  className="empresa-card-detail__trash-btn"
                  onClick={(e) => { e.stopPropagation(); setEtiquetaParaExcluir(et); }}
                  title="Excluir etiqueta"
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  ) : null;

  return (
    <div className={`ecd-etiquetas-picker ${variant === 'compact' ? 'ecd-etiquetas-picker--compact' : ''} ${className}`.trim()} ref={wrapRef}>
      {variant !== 'compact' && etiquetasManuais.length > 0 && (
        <div className="ecd-etiquetas-picker__chips">
          {etiquetasManuais.map((et) => (
            <span key={et.id} className={`eq-etiqueta eq-etiqueta--${et.cor || 'cinza'}`}>{et.nome}</span>
          ))}
        </div>
      )}
      <div className="empresa-card-detail__dropdown-wrap">
        <button
          ref={btnRef}
          type="button"
          className={variant === 'compact' ? 'eq-card__btn-etiqueta' : 'ui-btn-ghost'}
          onClick={(e) => { e.stopPropagation(); abrirDropdown(); }}
          title="Gerenciar etiquetas"
        >
          {variant === 'compact' ? 'Etiquetas' : 'Etiquetas'}
        </button>
        {variant === 'compact' && aberto && typeof document !== 'undefined'
          ? createPortal(dropdown, document.body)
          : aberto && dropdown}
      </div>

      {etiquetaParaExcluir && (
        <div className="empresa-card-detail__confirm-overlay" onClick={() => !excluindo && setEtiquetaParaExcluir(null)}>
          <div className="empresa-card-detail__confirm-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="empresa-card-detail__confirm-titulo">Excluir etiqueta</h3>
            <p className="empresa-card-detail__confirm-texto">
              Excluir &quot;{etiquetaParaExcluir.nome}&quot;? Será removida de todos os cartões.
            </p>
            <div className="empresa-card-detail__confirm-botoes">
              <button type="button" className="empresa-card-detail__confirm-btn empresa-card-detail__confirm-btn--cancelar" onClick={() => setEtiquetaParaExcluir(null)} disabled={excluindo}>Cancelar</button>
              <button type="button" className="empresa-card-detail__confirm-btn empresa-card-detail__confirm-btn--excluir" onClick={confirmarExcluir} disabled={excluindo}>
                {excluindo ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {AlertDialog}
    </div>
  );
}
