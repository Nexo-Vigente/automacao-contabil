'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import contabilService from '@/services/contabilService';
import DeleteModal from '@/components/DeleteModal/DeleteModal';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';

import { useAuth } from '@/contexts/AuthContext';
import { useCartaoLivre } from '@/contexts/CartaoLivreContext';
import { useAppAlert } from '@/hooks/useAppAlert';
import EtiquetasCartaoPicker from '@/components/EmpresasQuadro/EtiquetasCartaoPicker';
import { filtrarQuadroPorMock } from '@/lib/empresaSandbox';
import '@/app/empresas-quadro/empresas-quadro.css';

const REGIME_LABEL = {
  simples_nacional: 'SIMPLES NACIONAL',
  lucro_presumido: 'LUCRO PRESUMIDO',
  mei: 'MEI',
  lucro_real: 'LUCRO REAL',
};

const REGIME_COR = {
  simples_nacional: 'verde',
  lucro_presumido: 'amarelo',
  mei: 'roxo',
  lucro_real: 'vermelho',
};

function certificadoEtiquetaLabel(cert) {
  if (!cert?.configurado) return null;
  if (cert.expirado) return 'Certificado expirado';
  if (cert.validoAte) {
    const d = new Date(cert.validoAte).toLocaleDateString('pt-BR', {
      month: '2-digit',
      year: 'numeric',
    });
    return `Certificado até ${d}`;
  }
  return 'Certificado ativo';
}

function certificadoEtiquetaCor(cert) {
  if (cert?.expirado || cert?.venceEmBreve) return 'cert-warn';
  return 'cert';
}

function CartaoQuadro({ cartao, coluna, index, onExcluir, onAbrirDetalhe, onAbrirEmpresa, onEtiquetasChange, onDragStart, onDragEnd, onDrop }) {
  const ehCartaoEmpresa = !!cartao.empresa_id;
  const regimeKey = cartao.regime_tributario || 'lucro_presumido';
  const regimeLabel = REGIME_LABEL[regimeKey] || regimeKey;
  const regimeCor = REGIME_COR[regimeKey] || 'cinza';
  const titulo = ehCartaoEmpresa ? (cartao.nome_fantasia || cartao.razao_social) : (cartao.titulo || 'Cartão');
  const subtitulo = ehCartaoEmpresa && cartao.nome_fantasia ? cartao.razao_social : null;

  function handleClick() {
    if (ehCartaoEmpresa && cartao.empresa_id && onAbrirEmpresa) {
      onAbrirEmpresa(cartao.empresa_id);
      return;
    }
    onAbrirDetalhe(cartao);
  }

  return (
    <div
      className="eq-card"
      draggable={!!onDragStart}
      onClick={handleClick}
      onDragStart={(e) => {
        if (e.target.closest('.eq-card__btn-excluir')) {
          e.preventDefault();
          return;
        }
        onDragStart && onDragStart(e, cartao, coluna);
      }}
      onDragEnd={() => onDragEnd && onDragEnd()}
      onDragOver={(e) => {
        if (onDrop) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
        }
      }}
      onDrop={(e) => onDrop && onDrop(e, coluna, index)}
    >
      <div className="eq-card__labels">
        {ehCartaoEmpresa && (
          <span className={`eq-etiqueta eq-etiqueta--${regimeCor}`}>{regimeLabel}</span>
        )}
        {ehCartaoEmpresa && (cartao.anexos_simples || []).map((a) => (
          <span key={a} className="eq-etiqueta eq-etiqueta--roxo">ANEXO {a}</span>
        ))}
        {ehCartaoEmpresa && cartao.municipio && (
          <span className="eq-etiqueta eq-etiqueta--rosa">{String(cartao.municipio).toUpperCase()}</span>
        )}
        {ehCartaoEmpresa && cartao.certificado?.configurado && certificadoEtiquetaLabel(cartao.certificado) && (
          <span className={`eq-etiqueta eq-etiqueta--${certificadoEtiquetaCor(cartao.certificado)}`}>
            {certificadoEtiquetaLabel(cartao.certificado)}
          </span>
        )}
        {cartao.etiquetas_manuais?.map((et) => (
          <span key={et.id} className={`eq-etiqueta eq-etiqueta--${et.cor}`}>{et.nome}</span>
        ))}
      </div>
      <div className="eq-card__titulo">{titulo}</div>
      {subtitulo && <div className="eq-card__subtitulo">{subtitulo}</div>}
      <div className="eq-card__acoes">
        <EtiquetasCartaoPicker
          cartaoId={cartao.id}
          etiquetasManuais={cartao.etiquetas_manuais || []}
          onEtiquetasChange={(list) => onEtiquetasChange?.(cartao.id, list)}
          variant="compact"
        />
        <button
          type="button"
          className="eq-card__btn-excluir"
          onClick={(e) => { e.stopPropagation(); onExcluir(cartao); }}
          title={ehCartaoEmpresa ? 'Excluir empresa' : 'Excluir cartão'}
        >
          Excluir
        </button>
      </div>
    </div>
  );
}

function tarefaEmpresaId(cartao) {
  const marca = String(cartao?.nota || '').match(/^empresa-tarefa:(\d+)/);
  return marca ? marca[1] : '';
}

export default function EmpresasQuadroBoard({ embedded = false, onAbrirEmpresa, mostrarMock = false, empresaTarefaId = null, cabecalho = false, acoesExtra = null }) {
  const { token, loading: authLoading } = useAuth();
  const { abrirCartao, fecharCartao, atualizarCartao, instancias } = useCartaoLivre();
  const { showAlert, AlertDialog } = useAppAlert();
  const [colunas, setColunas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [itemParaExcluir, setItemParaExcluir] = useState(null);
  const [addCartaoDropdownColuna, setAddCartaoDropdownColuna] = useState(null);
  const [novoCartaoTitulo, setNovoCartaoTitulo] = useState('');
  const [mostrarInputCartaoVazio, setMostrarInputCartaoVazio] = useState(false);
  const [criandoCartaoVazio, setCriandoCartaoVazio] = useState(false);
  const addCartaoRef = useRef(null);
  const addCartaoDropdownRef = useRef(null);
  const [dropdownPos, setDropdownPos] = useState({ top: 0, left: 0 });
  const [excluindo, setExcluindo] = useState(false);
  const [novaColunaAberta, setNovaColunaAberta] = useState(false);
  const [nomeNovaColuna, setNomeNovaColuna] = useState('');
  const [criandoColuna, setCriandoColuna] = useState(false);
  const [colunaParaExcluir, setColunaParaExcluir] = useState(null);
  const [excluindoColuna, setExcluindoColuna] = useState(false);
  const [colunaEditando, setColunaEditando] = useState(null);

  const colunasVisiveis = useMemo(() => {
    const base = filtrarQuadroPorMock(colunas, mostrarMock);
    return base.map((col) => ({
      ...col,
      cartoes: (col.cartoes || []).filter((cartao) => {
        const dono = tarefaEmpresaId(cartao);
        if (empresaTarefaId) return dono === String(empresaTarefaId);
        return !dono;
      }),
    }));
  }, [colunas, mostrarMock, empresaTarefaId]);
  const [nomeEditado, setNomeEditado] = useState('');
  const [salvandoColuna, setSalvandoColuna] = useState(false);
  const [colunaArrastando, setColunaArrastando] = useState(null);
  const [colunaDropTarget, setColunaDropTarget] = useState(null);
  const [cartaoArrastando, setCartaoArrastando] = useState(null);
  const [quadroOrigemCartao, setQuadroOrigemCartao] = useState(null);
  const [colunaDropTargetCartao, setColunaDropTargetCartao] = useState(null);
  const boardWrapperRef = useRef(null);
  const scrollRafRef = useRef(null);

  useEffect(() => {
    if (!Object.keys(instancias).length) return;
    setColunas((prev) => prev.map((col) => ({
      ...col,
      cartoes: (col.cartoes || []).map((c) => {
        const inst = instancias[c.id];
        if (!inst) return c;
        return { ...c, titulo: inst.cartao.titulo, nota: inst.cartao.nota, etiquetas_manuais: inst.cartao.etiquetas_manuais ?? c.etiquetas_manuais };
      }),
    })));
  }, [instancias]);

  function carregarQuadro() {
    const token = typeof window !== 'undefined' ? localStorage.getItem('auth_token') : null;
    if (!token) {
      setLoading(false);
      setError('__LOGIN__');
      return;
    }
    setLoading(true);
    setError('');
    contabilService.getQuadro()
      .then((data) => {
        setColunas(Array.isArray(data) ? data : []);
        setError('');
      })
      .catch((err) => {
        const msg = err.message || '';
        const isAuth = err.isAuthError || /token|login|não autenticado|sessão/i.test(msg);
        setError(
          isAuth
            ? 'Sessão expirada. Faça login novamente para ver suas empresas.'
            : msg || 'Não foi possível carregar. Tente novamente.'
        );
        setColunas([]);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    if (authLoading) return;
    if (!token) {
      setLoading(false);
      setError('__LOGIN__');
      return;
    }
    carregarQuadro();
  }, [token, authLoading]);

  useEffect(() => {
    function handleClickOutsideAddCartao(e) {
      const inButton = addCartaoRef.current?.contains(e.target);
      const inDropdown = addCartaoDropdownRef.current?.contains(e.target);
      if (!inButton && !inDropdown) {
        setAddCartaoDropdownColuna(null);
        setNovoCartaoTitulo('');
        setMostrarInputCartaoVazio(false);
      }
    }
    if (addCartaoDropdownColuna) {
      document.addEventListener('mousedown', handleClickOutsideAddCartao);
      return () => document.removeEventListener('mousedown', handleClickOutsideAddCartao);
    }
  }, [addCartaoDropdownColuna]);

  useEffect(() => {
    if (!cartaoArrastando) return;
    const EDGE_ZONE = 80;
    const SCROLL_SPEED = 12;
    function handleDragOverScroll(e) {
      const el = boardWrapperRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX;
      const distFromLeft = x - rect.left;
      const distFromRight = rect.right - x;
      let delta = 0;
      if (distFromLeft < EDGE_ZONE && distFromLeft > 0) delta = -SCROLL_SPEED;
      else if (distFromRight < EDGE_ZONE && distFromRight > 0) delta = SCROLL_SPEED;
      if (delta !== 0) {
        if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = requestAnimationFrame(() => {
          el.scrollLeft += delta;
          scrollRafRef.current = null;
        });
      }
    }
    document.addEventListener('dragover', handleDragOverScroll, { passive: true });
    return () => {
      document.removeEventListener('dragover', handleDragOverScroll);
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, [cartaoArrastando]);

  async function handleReordenarColunas(novaOrdemIds) {
    if (novaOrdemIds.length === 0) return;
    try {
      await contabilService.reordenarColunas(novaOrdemIds);
      setColunas((prev) => {
        const porId = Object.fromEntries(prev.map((c) => [c.id, c]));
        return novaOrdemIds.map((id) => porId[id]).filter(Boolean);
      });
    } catch (err) {
      showAlert(err.message || 'Erro ao reordenar colunas');
    }
  }

  function handleDragStartColuna(e, coluna) {
    e.dataTransfer.setData('colunaId', String(coluna.id));
    e.dataTransfer.effectAllowed = 'move';
    setColunaArrastando(coluna.id);
  }

  function handleDragOverColuna(e, coluna) {
    if (cartaoArrastando) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (colunaArrastando !== coluna.id) setColunaDropTarget(coluna.id);
  }

  function handleDragLeaveColuna() {
    setColunaDropTarget(null);
  }

  function handleDropColuna(e, colunaAlvo) {
    e.preventDefault();
    setColunaDropTarget(null);
    setColunaArrastando(null);
    const colunaId = parseInt(e.dataTransfer.getData('colunaId'), 10);
    if (isNaN(colunaId) || colunaId === colunaAlvo.id) return;
    const idxOrigem = colunas.findIndex((c) => c.id === colunaId);
    const idxDestino = colunas.findIndex((c) => c.id === colunaAlvo.id);
    if (idxOrigem < 0 || idxDestino < 0) return;
    const novaOrdem = [...colunas];
    const [removida] = novaOrdem.splice(idxOrigem, 1);
    novaOrdem.splice(idxDestino, 0, removida);
    handleReordenarColunas(novaOrdem.map((c) => c.id));
  }

  function handleDragEndColuna() {
    setColunaArrastando(null);
    setColunaDropTarget(null);
  }

  function handleDragStartCartao(e, cartao, coluna) {
    e.dataTransfer.setData('cartaoId', String(cartao.id));
    e.dataTransfer.setData('quadroOrigemId', String(coluna.id));
    e.dataTransfer.effectAllowed = 'move';
    setCartaoArrastando(cartao.id);
    setQuadroOrigemCartao(coluna.id);
  }

  function handleDragOverCartao(e, coluna) {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    setColunaDropTargetCartao(coluna.id);
  }

  function handleDragLeaveCartao() {
    setColunaDropTargetCartao(null);
  }

  async function handleDropCartao(e, colunaDestino, indexDestino = -1) {
    e.preventDefault();
    e.stopPropagation();
    setColunaDropTargetCartao(null);
    setCartaoArrastando(null);
    setQuadroOrigemCartao(null);
    const cartaoId = parseInt(e.dataTransfer.getData('cartaoId'), 10);
    const quadroOrigemId = parseInt(e.dataTransfer.getData('quadroOrigemId'), 10);
    if (isNaN(cartaoId)) return;
    const mesmaColuna = quadroOrigemId === colunaDestino.id;
    try {
      if (mesmaColuna) {
        const coluna = colunas.find((c) => c.id === quadroOrigemId);
        const cartoes = coluna?.cartoes || [];
        const idxOrigem = cartoes.findIndex((c) => c.id === cartaoId);
        if (idxOrigem < 0) return;
        const targetIdx = indexDestino >= 0 ? indexDestino : cartoes.length - 1;
        if (idxOrigem === targetIdx) return;
        const novaOrdem = [...cartoes];
        const [removido] = novaOrdem.splice(idxOrigem, 1);
        novaOrdem.splice(targetIdx, 0, removido);
        await contabilService.reordenarCartoes(quadroOrigemId, novaOrdem.map((c) => c.id));
        setColunas((prev) =>
          prev.map((col) =>
            col.id === quadroOrigemId ? { ...col, cartoes: novaOrdem } : col
          )
        );
      } else {
        await contabilService.moverCartaoQuadro(cartaoId, colunaDestino.id);
        const colunaOrigem = colunas.find((col) => col.id === quadroOrigemId);
        const cartao = colunaOrigem?.cartoes?.find((c) => c.id === cartaoId);
        if (!cartao) return;
        const colunaDest = colunas.find((col) => col.id === colunaDestino.id);
        let cartoesDest = [...(colunaDest?.cartoes || []), { ...cartao, quadro_id: colunaDestino.id }];
        if (indexDestino >= 0 && indexDestino < cartoesDest.length - 1) {
          const movido = cartoesDest.pop();
          cartoesDest.splice(indexDestino, 0, movido);
        }
        if (cartoesDest.length > 0) {
          await contabilService.reordenarCartoes(colunaDestino.id, cartoesDest.map((c) => c.id));
        }
        setColunas((prev) =>
          prev.map((col) => {
            if (col.id === quadroOrigemId) {
              return { ...col, cartoes: (col.cartoes || []).filter((c) => c.id !== cartaoId) };
            }
            if (col.id === colunaDestino.id) {
              return { ...col, cartoes: cartoesDest };
            }
            return col;
          })
        );
      }
    } catch (err) {
      showAlert(err.message || 'Erro ao mover empresa');
    }
  }

  function handleDragEndCartao() {
    setCartaoArrastando(null);
    setQuadroOrigemCartao(null);
    setColunaDropTargetCartao(null);
  }

  async function handleSalvarNomeColuna() {
    if (!colunaEditando || !nomeEditado.trim()) {
      setColunaEditando(null);
      setNomeEditado('');
      return;
    }
    setSalvandoColuna(true);
    try {
      await contabilService.atualizarColuna(colunaEditando, nomeEditado.trim());
      const data = await contabilService.getQuadro();
      setColunas(Array.isArray(data) ? data : []);
      setColunaEditando(null);
      setNomeEditado('');
    } catch (err) {
      showAlert(err.message || 'Erro ao atualizar nome da coluna');
    } finally {
      setSalvandoColuna(false);
    }
  }

  async function handleExcluirColuna() {
    if (!colunaParaExcluir) return;
    setExcluindoColuna(true);
    try {
      await contabilService.excluirColuna(colunaParaExcluir.id);
      const data = await contabilService.getQuadro();
      setColunas(Array.isArray(data) ? data : []);
      setColunaParaExcluir(null);
    } catch (err) {
      showAlert(err.message || 'Erro ao excluir coluna');
    } finally {
      setExcluindoColuna(false);
    }
  }

  async function handleCriarColuna() {
    const nome = nomeNovaColuna.trim();
    if (!nome) return;
    setCriandoColuna(true);
    try {
      await contabilService.criarColuna(nome);
      const data = await contabilService.getQuadro();
      setColunas(Array.isArray(data) ? data : []);
      setNomeNovaColuna('');
      setNovaColunaAberta(false);
    } catch (err) {
      showAlert(err.message || 'Erro ao criar coluna');
    } finally {
      setCriandoColuna(false);
    }
  }

  async function handleConfirmarExclusao() {
    if (!itemParaExcluir) return;
    setExcluindo(true);
    try {
      if (itemParaExcluir.empresa_id) {
        await contabilService.deleteEmpresa(itemParaExcluir.empresa_id);
      } else {
        await contabilService.excluirCartao(itemParaExcluir.id);
      }
      setColunas((prev) => prev.map((q) => ({
        ...q,
        cartoes: (q.cartoes || []).filter((c) => c.id !== itemParaExcluir.id),
      })));
      setItemParaExcluir(null);
      if (!itemParaExcluir.empresa_id) {
        fecharCartao(itemParaExcluir.id);
      }
    } catch (err) {
      showAlert(err.message || 'Erro ao excluir');
    } finally {
      setExcluindo(false);
    }
  }

  function patchEtiquetasCartao(cartaoId, etiquetas) {
    setColunas((prev) => prev.map((col) => ({
      ...col,
      cartoes: (col.cartoes || []).map((c) =>
        (c.id === cartaoId ? { ...c, etiquetas_manuais: etiquetas } : c)),
    })));
    atualizarCartao(cartaoId, { etiquetas_manuais: etiquetas });
  }

  async function handleCriarCartaoVazio(coluna) {
    const titulo = novoCartaoTitulo.trim() || 'Cartão sem título';
    const quadroId = coluna?.id;
    if (!quadroId) return;
    setCriandoCartaoVazio(true);
    setAddCartaoDropdownColuna(null);
    setNovoCartaoTitulo('');
    setMostrarInputCartaoVazio(false);
    try {
      const criado = await contabilService.criarCartaoVazio(titulo, quadroId);
      if (empresaTarefaId && criado?.id) {
        await contabilService.atualizarCartaoLivre(criado.id, {
          nota: `empresa-tarefa:${empresaTarefaId}`,
        });
      }
      const data = await contabilService.getQuadro();
      setColunas(Array.isArray(data) ? data : []);
    } catch (err) {
      showAlert(err.message || 'Erro ao criar cartão');
    } finally {
      setCriandoCartaoVazio(false);
    }
  }

  function abrirNovaTarefa(event) {
    const coluna = colunasVisiveis[0];
    if (!coluna) {
      setNovaColunaAberta(true);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setDropdownPos({ top: rect.bottom + 6, left: Math.max(8, rect.right - 280) });
    setNovoCartaoTitulo('');
    setMostrarInputCartaoVazio(true);
    setAddCartaoDropdownColuna(coluna);
  }

  return (
    <div className={`empresas-quadro-page${embedded ? ' empresas-quadro-page--embedded' : ''}${cabecalho ? ' empresas-quadro-page--cabecalho' : ''}`}>
      {cabecalho && (
        <header className="eh-bloco__header">
          <div className="eh-bloco__id">
            <span className="eh-bloco__marca" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="14" y="4" width="7" height="10" rx="1.5" /></svg>
            </span>
            <div>
              <h3>Quadro livre</h3>
              <p>{empresaTarefaId ? 'Tarefas desta empresa, fora do fluxo automático.' : 'Tarefas soltas da carteira, fora do fluxo automático.'}</p>
            </div>
          </div>
          <div className="eh-bloco__controles">
            <button type="button" className="eh-bloco__suave" onClick={abrirNovaTarefa} disabled={loading}>+ Nova tarefa</button>
            {acoesExtra}
          </div>
        </header>
      )}
      {loading ? (
        <div className="eq-loading">
          <div className="eq-spinner"></div>
          <p>Carregando quadro...</p>
        </div>
      ) : error === '__LOGIN__' ? (
        embedded ? null : <LoginPrompt />
      ) : error ? (
        <div className="eq-empty">
          <p>{error}</p>
          <div className="eq-empty__botoes">
            <button className="eq-btn" onClick={carregarQuadro}>Tentar novamente</button>
            <Link href="/cadastro" className="eq-btn eq-btn--secundario">
              Cadastrar empresas
            </Link>
          </div>
        </div>
      ) : (
        <>
        <div className="eq-board-wrapper" ref={boardWrapperRef}>
          <div className="eq-board">
          {colunasVisiveis.map((coluna) => (
            <div
              key={coluna.id}
              className={`eq-coluna ${colunaDropTarget === coluna.id ? 'eq-coluna--drag-over' : ''} ${colunaArrastando === coluna.id ? 'eq-coluna--arrastando' : ''}`}
              onDragOver={(e) => handleDragOverColuna(e, coluna)}
              onDragLeave={handleDragLeaveColuna}
              onDrop={(e) => handleDropColuna(e, coluna)}
            >
              <div className="eq-coluna__header">
                <span
                  className="eq-coluna__grip"
                  draggable
                  onDragStart={(e) => handleDragStartColuna(e, coluna)}
                  onDragEnd={handleDragEndColuna}
                  title="Arrastar para reordenar"
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>
                </span>
                <span className="eq-coluna__nome">{coluna.nome}</span>
                <span className="eq-coluna__badge">{coluna.cartoes?.length || 0}</span>
                <button
                  type="button"
                  className="eq-coluna__btn-editar"
                  onClick={(e) => {
                    e.stopPropagation();
                    setColunaEditando(coluna.id);
                    setNomeEditado(coluna.nome);
                  }}
                  title="Editar nome da coluna"
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                {coluna.eh_coluna_padrao !== true && (
                  <button
                    type="button"
                    className="eq-coluna__btn-excluir"
                    onClick={(e) => { e.stopPropagation(); setColunaParaExcluir(coluna); }}
                    title="Excluir coluna"
                  >
                    ×
                  </button>
                )}
              </div>
              <div
                className={`eq-coluna__cartoes ${colunaDropTargetCartao === coluna.id ? 'eq-coluna__cartoes--drag-over' : ''}`}
                onDragOver={(e) => handleDragOverCartao(e, coluna)}
                onDragLeave={handleDragLeaveCartao}
                onDrop={(e) => handleDropCartao(e, coluna, -1)}
              >
                {(coluna.cartoes || []).map((cartao, index) => (
                  <CartaoQuadro
                    key={cartao.id}
                    cartao={cartao}
                    coluna={coluna}
                    index={index}
                    onExcluir={setItemParaExcluir}
                    onAbrirDetalhe={(c) => abrirCartao(c)}
                    onAbrirEmpresa={onAbrirEmpresa}
                    onEtiquetasChange={patchEtiquetasCartao}
                    onDragStart={handleDragStartCartao}
                    onDragEnd={handleDragEndCartao}
                    onDrop={handleDropCartao}
                  />
                ))}
                <div
                  className="eq-add-card-wrap"
                  ref={addCartaoDropdownColuna?.id === coluna.id ? addCartaoRef : null}
                >
                  <button
                    type="button"
                    className={`eq-add-card ${addCartaoDropdownColuna?.id === coluna.id ? 'eq-add-card--aberto' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (addCartaoDropdownColuna?.id === coluna.id) {
                        setAddCartaoDropdownColuna(null);
                        setNovoCartaoTitulo('');
                        setMostrarInputCartaoVazio(false);
                      } else {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setDropdownPos({ top: rect.top, left: rect.right + 8 });
                        setAddCartaoDropdownColuna(coluna);
                      }
                    }}
                  >
                    {empresaTarefaId ? '+ Nova tarefa' : '+ Adicionar um cartão'}
                  </button>
                </div>
              </div>
            </div>
          ))}
          {novaColunaAberta ? (
            <div className="eq-coluna eq-coluna--nova">
              <div className="eq-coluna__header">
                <input
                  type="text"
                  className="eq-coluna__input"
                  placeholder="Nome da coluna (ex: TAREFAS)"
                  value={nomeNovaColuna}
                  onChange={(e) => setNomeNovaColuna(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCriarColuna()}
                  autoFocus
                />
              </div>
              <div className="eq-coluna__cartoes">
                <button
                  type="button"
                  className="eq-btn-criar"
                  onClick={handleCriarColuna}
                  disabled={!nomeNovaColuna.trim() || criandoColuna}
                >
                  {criandoColuna ? 'Criando...' : 'Criar coluna'}
                </button>
                <button
                  type="button"
                  className="eq-btn-cancelar"
                  onClick={() => { setNovaColunaAberta(false); setNomeNovaColuna(''); }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : colunas.length > 0 ? (
            <button
              type="button"
              className="eq-add-coluna"
              onClick={() => setNovaColunaAberta(true)}
            >
              + Adicionar uma coluna
            </button>
          ) : null}
          {colunas.length === 0 && !novaColunaAberta && (
            <div className="eq-empty" style={{ width: '100%', flex: '1 1 100%' }}>
              <p>Nenhuma coluna ainda. Clique em &quot;Adicionar uma coluna&quot; para começar.</p>
              <button type="button" className="eq-btn" onClick={() => setNovaColunaAberta(true)}>Adicionar coluna</button>
            </div>
          )}
          </div>
        </div>
        {!empresaTarefaId && colunas.length > 0 && colunas.every((c) => !(c.cartoes?.length)) && (
          <div className="eq-empty eq-empty--abaixo">
            <p>Você ainda não tem empresas cadastradas.</p>
            <Link href="/cadastro" className="eq-btn">
              Cadastrar primeira empresa
            </Link>
          </div>
        )}
        </>
      )}

      <DeleteModal
        item={itemParaExcluir}
        onConfirm={handleConfirmarExclusao}
        onCancel={() => setItemParaExcluir(null)}
        loading={excluindo}
      />

      {addCartaoDropdownColuna && typeof document !== 'undefined' && createPortal(
          <div
            className="eq-add-card-dropdown eq-add-card-dropdown--portal"
            style={{ top: dropdownPos.top, left: dropdownPos.left }}
            ref={addCartaoDropdownRef}
          >
            {!mostrarInputCartaoVazio ? (
              <>
                {!empresaTarefaId && (
                <Link
                  href={`/cadastro?quadro_id=${addCartaoDropdownColuna.id}`}
                  className="eq-add-card-dropdown__item"
                  onClick={() => { setAddCartaoDropdownColuna(null); setNovoCartaoTitulo(''); setMostrarInputCartaoVazio(false); }}
                >
                  Cadastrar empresa (CNPJ)
                </Link>
                )}
                <button
                  type="button"
                  className="eq-add-card-dropdown__item"
                  onClick={() => setMostrarInputCartaoVazio(true)}
                >
                  {empresaTarefaId ? 'Nova tarefa desta empresa' : 'Criar cartão vazio'}
                </button>
              </>
            ) : (
              <>
                <div className="eq-add-card-dropdown__titulo-wrap">
                  <label className="eq-add-card-dropdown__label">Título do cartão</label>
                  <input
                    type="text"
                    className="eq-add-card-dropdown__input"
                    placeholder="ex: Reunião, Ideias, Tarefas..."
                    value={novoCartaoTitulo}
                    onChange={(e) => setNovoCartaoTitulo(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCriarCartaoVazio(addCartaoDropdownColuna);
                      if (e.key === 'Escape') setMostrarInputCartaoVazio(false);
                    }}
                    autoFocus
                  />
                </div>
                <div className="eq-add-card-dropdown__actions">
                  <button
                    type="button"
                    className="eq-add-card-dropdown__item eq-add-card-dropdown__item--secundario"
                    onClick={() => { setMostrarInputCartaoVazio(false); setNovoCartaoTitulo(''); }}
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    className="eq-add-card-dropdown__item eq-add-card-dropdown__item--acao"
                    onClick={() => handleCriarCartaoVazio(addCartaoDropdownColuna)}
                    disabled={criandoCartaoVazio || !novoCartaoTitulo.trim()}
                  >
                    {criandoCartaoVazio ? 'Criando...' : 'Criar'}
                  </button>
                </div>
              </>
            )}
          </div>,
        document.body
      )}

      {colunaParaExcluir && (
        <div className="eq-modal-overlay" onClick={() => setColunaParaExcluir(null)}>
          <div className="eq-modal eq-modal--pequeno" onClick={(e) => e.stopPropagation()}>
            <h2 className="eq-modal__titulo">Excluir coluna</h2>
            <p className="eq-modal__texto">
              Excluir a coluna &quot;{colunaParaExcluir.nome}&quot;? Os cartões serão movidos para a coluna padrão da carteira.
            </p>
            <div className="eq-modal__botoes">
              <button
                type="button"
                className="eq-btn eq-btn--secundario"
                onClick={() => setColunaParaExcluir(null)}
                disabled={excluindoColuna}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="eq-btn eq-btn--perigo"
                onClick={handleExcluirColuna}
                disabled={excluindoColuna}
              >
                {excluindoColuna ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {colunaEditando && (
        <div className="eq-modal-overlay" onClick={() => { setColunaEditando(null); setNomeEditado(''); }}>
          <div className="eq-modal eq-modal--pequeno eq-modal--editar-coluna" onClick={(e) => e.stopPropagation()}>
            <h2 className="eq-modal__titulo">Editar nome da coluna</h2>
            <input
              type="text"
              className="eq-coluna__input"
              placeholder="Nome da coluna (ex: TAREFAS)"
              value={nomeEditado}
              onChange={(e) => setNomeEditado(e.target.value)}
              disabled={salvandoColuna}
              autoFocus
            />
            <div className="eq-modal__botoes">
              <button
                type="button"
                className="eq-btn eq-btn--secundario"
                onClick={() => { setColunaEditando(null); setNomeEditado(''); }}
                disabled={salvandoColuna}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="eq-btn eq-btn-criar"
                onClick={handleSalvarNomeColuna}
                disabled={!nomeEditado.trim() || salvandoColuna}
              >
                {salvandoColuna ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </div>
        </div>
      )}
      {AlertDialog}
    </div>
  );
}
