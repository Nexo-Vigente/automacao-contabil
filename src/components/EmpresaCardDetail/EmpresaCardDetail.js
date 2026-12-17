'use client';

import { notificarToast } from '@/components/Toast/Toast';
import { Fragment, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import DeleteModal from '@/components/DeleteModal/DeleteModal';
import '../../app/cadastro/cadastro.css';
import './EmpresaCardDetail.css';
import '@/app/fiscal-modulos.css';
import CpsModals from './CpsModals';
import DistratoModals from './DistratoModals';
import CartaMigracaoModals from './CartaMigracaoModals';
import CertificadoModal from './CertificadoModal';
import './CertificadoModal.css';
import { readCpsMeta, readCpsReturnAfterSocio } from './cpsStorage';
import DadosEmpresaPanel from './DadosEmpresaPanel';
import EmpresaAnexosSnPanel from './EmpresaAnexosSnPanel';
import { useAppAlert } from '@/hooks/useAppAlert';
import useTenantModulos from '@/hooks/useTenantModulos';
import { tenantTemTresModelosCps } from '@/lib/entitlements';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripChipButton, HubStripPillSelect, HubStripSep } from '@/components/EmpresaHub/HubStripControls';

/* Mesmos labels e cores do card (CartaoQuadro em empresas-quadro) */
const REGIME_LABEL = {
  simples_nacional: 'SIMPLES NACIONAL',
  lucro_presumido: 'LUCRO PRESUMIDO',
  mei: 'MEI',
  lucro_real: 'LUCRO REAL',
};
const REGIME_COR = {
  simples_nacional: 'verde',
  lucro_presumido: 'amarelo',
  mei: 'azul',
  lucro_real: 'amarelo',
};

/** Transforma URLs no texto em links clicáveis */
function linkifyText(text) {
  if (!text || typeof text !== 'string') return text;
  const urlRegex = /(https?:\/\/\S+|www\.\S+)/gi;
  const parts = text.split(urlRegex);
  return parts.map((part, i) => {
    const isUrl = part && (part.startsWith('http://') || part.startsWith('https://') || part.startsWith('www.'));
    if (isUrl) {
      const href = part.startsWith('http') ? part : `https://${part}`;
      return <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="empresa-card-detail__link">{part}</a>;
    }
    return part;
  });
}

function formatDataHora(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

const COMENTARIO_INPUT_MIN = 56;
const COMENTARIO_INPUT_MAX = 168; /* 3x min */

function ajustarAlturaTextarea(el, max = COMENTARIO_INPUT_MAX) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, max)}px`;
}

/** Normaliza periodicidade para grupo: mensal, trimestral, anual ou outros */
function normalizarPeriodicidade(p) {
  if (!p || typeof p !== 'string') return 'outros';
  const lower = p.toLowerCase();
  if (lower.includes('mensal')) return 'mensal';
  if (lower.includes('trimestral')) return 'trimestral';
  if (lower.includes('anual')) return 'anual';
  return 'outros';
}

/** Label e ordem para exibição */
const ORDEM_PERIODICIDADE = ['mensal', 'trimestral', 'anual', 'outros'];
const LABEL_PERIODICIDADE = { mensal: 'Mensal', trimestral: 'Trimestral', anual: 'Anual', outros: 'Outros' };

/** Extrai label curto do prazo para chip. Só mostra DD/MM para obrigações anuais. */
function formatarPrazoChip(prazo, periodicidadeNorm) {
  if (!prazo || typeof prazo !== 'string') return null;
  const t = prazo.trim();
  if (!t) return null;
  const mDia = t.match(/dia\s+(\d{1,2})\b/i);
  if (mDia) return `Dia ${mDia[1]}`;
  if (periodicidadeNorm === 'anual') {
    const mData = t.match(/(\d{1,2})\/(\d{1,2})/);
    if (mData) return `${String(mData[1]).padStart(2, '0')}/${String(mData[2]).padStart(2, '0')}`;
  }
  if (/último\s*dia\s*útil|últ\.?\s*dia\s*útil/i.test(t)) return 'Últ. dia útil';
  if (/por\s*operação|emissão\s*(?:a\s*cada|obrigatória)/i.test(t)) return 'Por operação';
  if (/conforme\s*(?:município|estado|municipal|legislação)/i.test(t)) return 'Conforme local';
  if (/declarações?\s*mensais/i.test(t)) return 'Mensal';
  if (t.length > 22) return t.slice(0, 20) + '…';
  return t;
}

/** Chip de prazo com tooltip à esquerda (abre pro lado esquerdo) */
function PrazoChipComTooltip({ prazo, periodicidadeNorm, labelChip }) {
  const [mostrar, setMostrar] = useState(false);
  if (!prazo || !labelChip) return null;
  return (
    <div
      className="empresa-card-detail__prazo-chip-wrap"
      onMouseEnter={() => setMostrar(true)}
      onMouseLeave={() => setMostrar(false)}
    >
      <span className={`empresa-card-detail__obrigacao-badge empresa-card-detail__obrigacao-badge--${periodicidadeNorm}`}>
        {labelChip}
      </span>
      {mostrar && (
        <div className={`empresa-card-detail__prazo-tooltip empresa-card-detail__prazo-tooltip--${periodicidadeNorm}`}>
          {prazo}
        </div>
      )}
    </div>
  );
}

/** Seção Obrigações acessórias (federal, estadual, municipal, trabalhista) com subgrupos por periodicidade */
function SecaoObrigacoes({ obrigacoes, loading }) {
  if (loading) {
    return (
      <div className="empresa-card-detail__obrigacoes ui-scroll-y">
        <h3 className="empresa-card-detail__obrigacoes-titulo">Obrigações acessórias</h3>
        <p className="empresa-card-detail__obrigacoes-loading">Carregando...</p>
      </div>
    );
  }
  const porTipo = {};
  (obrigacoes || []).forEach((o) => {
    const t = o.tipo || 'federal';
    if (!porTipo[t]) porTipo[t] = {};
    const peri = normalizarPeriodicidade(o.periodicidade);
    if (!porTipo[t][peri]) porTipo[t][peri] = [];
    porTipo[t][peri].push(o);
  });
  const ordemTipo = ['federal', 'estadual', 'municipal', 'trabalhista'];
  const labelsTipo = { federal: 'Federais', estadual: 'Estaduais', municipal: 'Municipais', trabalhista: 'Trabalhistas' };

  return (
    <div className="empresa-card-detail__obrigacoes ui-scroll-y">
      <h3 className="empresa-card-detail__obrigacoes-titulo">Obrigações acessórias</h3>
      {obrigacoes.length === 0 ? (
        <p className="empresa-card-detail__obrigacoes-vazio">Nenhuma obrigação cadastrada para este regime.</p>
      ) : (
        ordemTipo.filter((t) => porTipo[t] && Object.keys(porTipo[t]).length).map((tipo) => (
          <div key={tipo} className={`empresa-card-detail__obrigacoes-grupo empresa-card-detail__obrigacoes-grupo--${tipo}`}>
            <h4 className="empresa-card-detail__obrigacoes-grupo-titulo">{labelsTipo[tipo] || tipo}</h4>
            {ORDEM_PERIODICIDADE.filter((peri) => porTipo[tipo][peri]?.length).map((peri) => (
              <div key={peri} className="empresa-card-detail__obrigacoes-subgrupo">
                <h5 className={`empresa-card-detail__obrigacoes-subgrupo-titulo empresa-card-detail__obrigacoes-subgrupo-titulo--${peri}`}>
                  {LABEL_PERIODICIDADE[peri]}
                </h5>
                <ul className="empresa-card-detail__obrigacoes-lista">
                  {porTipo[tipo][peri].map((o) => {
                    const periNorm = normalizarPeriodicidade(o.periodicidade);
                    const prazoChip = formatarPrazoChip(o.prazo, periNorm);
                    return (
                      <li key={o.id} className="empresa-card-detail__obrigacao-item">
                        <span className="empresa-card-detail__obrigacao-nome">{o.nome}</span>
                        <div className="empresa-card-detail__obrigacao-chips">
                          {o.periodicidade && (
                            <span className={`empresa-card-detail__obrigacao-badge empresa-card-detail__obrigacao-badge--${periNorm}`}>
                              {LABEL_PERIODICIDADE[periNorm]}
                            </span>
                          )}
                          <PrazoChipComTooltip prazo={o.prazo} periodicidadeNorm={periNorm} labelChip={prazoChip} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ))
      )}
    </div>
  );
}

function formatPrazoDeclaracao(row) {
  if (row.data_entrega) {
    const m = String(row.data_entrega).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[3];
  }
  return row.dia_vencimento != null ? String(row.dia_vencimento) : '—';
}

const REGIME_LABEL_DECLARACAO = {
  simples_nacional: 'Simples',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  mei: 'MEI',
};

/** Declarações do mês (agenda Receita — aba Declarações). Mostra prazos e regimes aplicáveis. */
function SecaoDeclaracoes({ declaracoes, loading, mesAnoLabel, regimeEmpresa }) {
  if (loading) {
    return (
      <div className="empresa-card-detail__declaracoes ui-scroll-y">
        <h3 className="empresa-card-detail__declaracoes-titulo">Declarações do mês</h3>
        <p className="empresa-card-detail__declaracoes-loading">Carregando...</p>
      </div>
    );
  }
  const lista = Array.isArray(declaracoes) ? declaracoes : [];
  const regimeNorm = (regimeEmpresa || '').toLowerCase().trim().replace(/\s+/g, '_');
  return (
    <div className="empresa-card-detail__declaracoes ui-scroll-y">
      <h3 className="empresa-card-detail__declaracoes-titulo">Declarações do mês</h3>
      {mesAnoLabel && <p className="empresa-card-detail__declaracoes-mes">{mesAnoLabel}</p>}
      {lista.length === 0 ? (
        <p className="empresa-card-detail__declaracoes-vazio">Nenhuma declaração com prazo neste mês.</p>
      ) : (
        <ul className="empresa-card-detail__declaracoes-lista">
          {lista.map((row) => {
            const regimes = Array.isArray(row.regimes) ? row.regimes : [];
            const aplicaAoRegime = regimeNorm && regimes.includes(regimeNorm);
            return (
              <li
                key={row.id}
                className={`empresa-card-detail__declaracao-item ${aplicaAoRegime ? 'empresa-card-detail__declaracao-item--aplica' : ''}`}
              >
                <span className="empresa-card-detail__declaracao-prazo">{formatPrazoDeclaracao(row)}</span>
                <span className="empresa-card-detail__declaracao-desc" title={row.descricao || undefined}>
                  {row.descricao || '—'}
                </span>
                {regimes.length > 0 && (
                  <span className="empresa-card-detail__declaracao-regimes">
                    {regimes.map((r) => (
                      <span
                        key={r}
                        className={`empresa-card-detail__declaracao-badge ${r === 'simples_nacional' ? 'empresa-card-detail__declaracao-badge--simples' : ''} ${r === regimeNorm ? 'empresa-card-detail__declaracao-badge--seu' : ''}`}
                      >
                        {REGIME_LABEL_DECLARACAO[r] || r}
                      </span>
                    ))}
                  </span>
                )}
                {row.periodo_apuracao && (
                  <span className="empresa-card-detail__declaracao-periodo">{row.periodo_apuracao}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Seção Comentários e atividade (estilo Trello) — reutilizada no cartão livre */
export function SecaoComentarios({
  cartaoId,
  comentarios,
  loading,
  onRefresh,
  compact = false,
  recolhido = false,
  onToggleRecolher,
}) {
  const { showAlert, AlertDialog } = useAppAlert();
  const [novoComentario, setNovoComentario] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [editandoId, setEditandoId] = useState(null);
  const [editandoTexto, setEditandoTexto] = useState('');
  const [excluindoId, setExcluindoId] = useState(null);
  const [comentarioParaExcluir, setComentarioParaExcluir] = useState(null);
  const inputNovoRef = useRef(null);
  const inputEditRef = useRef(null);

  async function handleEnviar() {
    const texto = novoComentario.trim();
    if (!texto || !cartaoId || enviando) return;
    setEnviando(true);
    try {
      await contabilService.criarComentarioCartao(cartaoId, texto);
      setNovoComentario('');
      onRefresh?.();
    } catch (err) {
      showAlert(err.message || 'Erro ao adicionar comentário.');
    } finally {
      setEnviando(false);
    }
  }

  function iniciarEdicao(c) {
    setEditandoId(c.id);
    setEditandoTexto(c.conteudo || '');
  }

  useEffect(() => {
    if (editandoId && inputEditRef.current) {
      ajustarAlturaTextarea(inputEditRef.current);
    }
  }, [editandoId, editandoTexto]);

  useEffect(() => {
    if (inputNovoRef.current && !novoComentario) {
      ajustarAlturaTextarea(inputNovoRef.current);
    }
  }, [novoComentario]);

  function cancelarEdicao() {
    setEditandoId(null);
    setEditandoTexto('');
  }

  async function salvarEdicao() {
    if (!editandoId || !editandoTexto.trim()) return;
    setEnviando(true);
    try {
      await contabilService.editarComentarioCartao(cartaoId, editandoId, editandoTexto.trim());
      cancelarEdicao();
      onRefresh?.();
    } catch (err) {
      showAlert(err.message || 'Erro ao editar comentário.');
    } finally {
      setEnviando(false);
    }
  }

  async function confirmarExcluir() {
    if (!comentarioParaExcluir) return;
    const c = comentarioParaExcluir;
    setExcluindoId(c.id);
    try {
      await contabilService.excluirComentarioCartao(cartaoId, c.id);
      onRefresh?.();
    } catch (err) {
      showAlert(err.message || 'Erro ao excluir comentário.');
    } finally {
      setExcluindoId(null);
      setComentarioParaExcluir(null);
    }
  }

  if (recolhido) {
    return (
      <div className="empresa-card-detail__comentarios empresa-card-detail__comentarios--recolhido">
        <button
          type="button"
          className="empresa-card-detail__comentarios-expandir"
          onClick={onToggleRecolher}
          title="Abrir comentários"
          aria-label="Abrir comentários e atividade"
        >
          <span className="empresa-card-detail__comentarios-expandir-icon" aria-hidden="true">‹</span>
          <span className="empresa-card-detail__comentarios-expandir-label">Comentários</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`empresa-card-detail__comentarios${compact ? ' empresa-card-detail__comentarios--compact' : ''}`}>
      <h3 className="empresa-card-detail__comentarios-titulo">
        <span className="empresa-card-detail__comentarios-titulo-txt">Comentários e atividade</span>
        {typeof onToggleRecolher === 'function' ? (
          <button
            type="button"
            className="empresa-card-detail__comentarios-recolher"
            onClick={onToggleRecolher}
            title="Recolher comentários"
            aria-label="Recolher comentários"
          >
            ›
          </button>
        ) : null}
      </h3>
      <div className="empresa-card-detail__comentarios-novo">
        <textarea
          ref={inputNovoRef}
          className="empresa-card-detail__comentarios-input ui-scroll-y"
          placeholder="Escrever um comentário..."
          value={novoComentario}
          onChange={(e) => {
            setNovoComentario(e.target.value);
            ajustarAlturaTextarea(e.target);
          }}
          rows={2}
          disabled={enviando}
        />
        <div className="empresa-card-detail__comentarios-actions">
          <button
            type="button"
            className="empresa-card-detail__comentarios-btn"
            onClick={handleEnviar}
            disabled={!novoComentario.trim() || enviando}
          >
            {enviando ? 'Adicionando...' : 'Salvar'}
          </button>
          {novoComentario.trim() && (
            <button
              type="button"
              className="empresa-card-detail__comentario-cancel-btn"
              onClick={() => {
                setNovoComentario('');
                ajustarAlturaTextarea(inputNovoRef.current);
              }}
              disabled={enviando}
            >
              Cancelar
            </button>
          )}
        </div>
      </div>
      <div className="empresa-card-detail__comentarios-lista ui-scroll-y">
        {loading ? (
          <p className="empresa-card-detail__comentarios-loading">Carregando...</p>
        ) : comentarios.length === 0 ? (
          <p className="empresa-card-detail__comentarios-vazio">Nenhum comentário ainda.</p>
        ) : (
          comentarios.map((c) => {
            const iniciais = (c.user_name || 'U').split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);
            const isEditando = editandoId === c.id;
            const isExcluindo = excluindoId === c.id;
            return (
              <div key={c.id} className="empresa-card-detail__comentario-item">
                <div className="empresa-card-detail__comentario-header">
                  <span className="empresa-card-detail__comentario-avatar">{iniciais}</span>
                  <div className="empresa-card-detail__comentario-meta">
                    <span className="empresa-card-detail__comentario-author">{c.user_name || 'Usuário'}</span>
                    <span className="empresa-card-detail__comentario-data">{formatDataHora(c.created_at)}</span>
                  </div>
                  {c.can_edit && (
                    <div className="empresa-card-detail__comentario-actions">
                      <button
                        type="button"
                        className="empresa-card-detail__comentario-action-btn"
                        onClick={() => iniciarEdicao(c)}
                        disabled={isEditando || isExcluindo}
                        title="Editar"
                      >
                        Editar
                      </button>
                      <span className="empresa-card-detail__comentario-action-sep">·</span>
                      <button
                        type="button"
                        className="empresa-card-detail__comentario-action-btn empresa-card-detail__comentario-action-btn--danger"
                        onClick={() => setComentarioParaExcluir(c)}
                        disabled={isEditando || isExcluindo}
                        title="Excluir"
                      >
                        Excluir
                      </button>
                    </div>
                  )}
                </div>
                {isEditando ? (
                  <div className="empresa-card-detail__comentario-edit">
                    <textarea
                      ref={inputEditRef}
                      className="empresa-card-detail__comentarios-input ui-scroll-y"
                      value={editandoTexto}
                      onChange={(e) => {
                        setEditandoTexto(e.target.value);
                        ajustarAlturaTextarea(e.target);
                      }}
                      rows={3}
                      disabled={enviando}
                      autoFocus
                    />
                    <div className="empresa-card-detail__comentarios-actions">
                      <button
                        type="button"
                        className="empresa-card-detail__comentarios-btn"
                        onClick={salvarEdicao}
                        disabled={!editandoTexto.trim() || enviando}
                      >
                        Salvar
                      </button>
                      <button
                        type="button"
                        className="empresa-card-detail__comentario-cancel-btn"
                        onClick={cancelarEdicao}
                        disabled={enviando}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="empresa-card-detail__comentario-conteudo">{linkifyText(c.conteudo)}</div>
                )}
              </div>
            );
          })
        )}
      </div>
      {comentarioParaExcluir && (
        <div
          className="empresa-card-detail__confirm-overlay"
          onClick={() => setComentarioParaExcluir(null)}
        >
          <div
            className="empresa-card-detail__confirm-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="empresa-card-detail__confirm-titulo">Excluir comentário</h3>
            <p className="empresa-card-detail__confirm-texto">Excluir este comentário?</p>
            <div className="empresa-card-detail__confirm-botoes">
              <button
                type="button"
                className="empresa-card-detail__confirm-btn empresa-card-detail__confirm-btn--cancelar"
                onClick={() => setComentarioParaExcluir(null)}
                disabled={excluindoId === comentarioParaExcluir.id}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="empresa-card-detail__confirm-btn empresa-card-detail__confirm-btn--excluir"
                onClick={confirmarExcluir}
                disabled={excluindoId === comentarioParaExcluir.id}
              >
                {excluindoId === comentarioParaExcluir.id ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {AlertDialog}
    </div>
  );
}

const CORES_ETIQUETA = ['verde', 'amarelo', 'roxo', 'vermelho', 'rosa', 'azul', 'cinza'];

function ConfigFaixaControles({
  faixaRef,
  editRef,
  salvandoStatus,
  statusCliente,
  editDropdownOpen,
  criandoEtiqueta,
  novoNomeEtiqueta,
  novaCorEtiqueta,
  salvandoEtiqueta,
  etiquetasUser,
  etiquetasCartao,
  certLoading,
}) {
  return (
    <div className="cfg-hub-controles">
      {/* Ações do cliente (#1560), no formato chip da faixa e roláveis se não couberem (#1563). */}
      <div className="cfg-hub-acoes">
        <HubStripChipButton onClick={() => faixaRef.current.abrirCps()} title="Gerar contrato de prestação de serviços">
          Gerar CPS
        </HubStripChipButton>
        <HubStripChipButton onClick={() => faixaRef.current.abrirDistrato()}>Distrato</HubStripChipButton>
        <HubStripChipButton onClick={() => faixaRef.current.abrirCarta()} title="Carta de documentação">
          Carta
        </HubStripChipButton>
        <HubStripChipButton disabled={certLoading} onClick={() => faixaRef.current.abrirCertificado()}>
          {certLoading ? 'Certificado…' : 'Certificado'}
        </HubStripChipButton>
      </div>
      <HubStripSep />
      <HubStripPillSelect
        label={salvandoStatus ? 'Salvando' : 'Status'}
        id="cfg-hub-status"
        value={statusCliente}
        onChange={(e) => faixaRef.current.mudarStatus(e.target.value)}
      >
        <option value="ativo">Ativo</option>
        <option value="inativo">Inativo</option>
        <option value="inadimplente">Inadimplente</option>
      </HubStripPillSelect>
      <HubStripSep />
      {etiquetasCartao.map((et, i) => (
        <Fragment key={et.id}>
          {i > 0 && <HubStripSep />}
          <span className={`empresa-card-detail__badge empresa-card-detail__badge--${et.cor || 'cinza'}`}>{et.nome}</span>
        </Fragment>
      ))}
      {etiquetasCartao.length > 0 && <HubStripSep />}
      <div className="empresa-card-detail__dropdown-wrap" ref={editRef}>
        <HubStripChipButton
          active={editDropdownOpen}
          onClick={() => faixaRef.current.toggleEtiquetas()}
          title="Gerenciar etiquetas do cartão"
        >
          Etiquetas
        </HubStripChipButton>
        {editDropdownOpen && (
          <div className="empresa-card-detail__dropdown">
            <div className="empresa-card-detail__dropdown-section">
              <button
                type="button"
                className="empresa-card-detail__dropdown-item"
                onClick={() => faixaRef.current.iniciarCriarEtiqueta()}
              >
                + Criar etiqueta
              </button>
            </div>
            {criandoEtiqueta && (
              <div className="empresa-card-detail__dropdown-criar">
                <input
                  type="text"
                  placeholder="Nome da etiqueta"
                  value={novoNomeEtiqueta}
                  onChange={(e) => faixaRef.current.setNomeEtiqueta(e.target.value)}
                  className="empresa-card-detail__input-etiqueta"
                  autoFocus
                />
                <div className="empresa-card-detail__cores">
                  {CORES_ETIQUETA.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`empresa-card-detail__cor-btn empresa-card-detail__cor-btn--${c} ${novaCorEtiqueta === c ? 'empresa-card-detail__cor-btn--ativo' : ''}`}
                      onClick={() => faixaRef.current.setCorEtiqueta(c)}
                      title={c}
                    />
                  ))}
                </div>
                <div className="empresa-card-detail__dropdown-criar-actions">
                  <button type="button" className="empresa-card-detail__btn-cancelar" onClick={() => faixaRef.current.cancelarCriarEtiqueta()}>Cancelar</button>
                  <button type="button" className="empresa-card-detail__btn-salvar" onClick={() => faixaRef.current.criarEtiqueta()} disabled={!novoNomeEtiqueta.trim() || salvandoEtiqueta}>
                    {salvandoEtiqueta ? 'Salvando...' : 'Criar'}
                  </button>
                </div>
              </div>
            )}
            <div className="empresa-card-detail__dropdown-section">
              <span className="empresa-card-detail__dropdown-label">Etiquetas</span>
              {etiquetasUser.length === 0 && !criandoEtiqueta ? (
                <p className="empresa-card-detail__dropdown-vazio">Nenhuma etiqueta. Crie uma acima.</p>
              ) : (
                etiquetasUser.map((et) => {
                  const jaAdicionada = etiquetasCartao.some((ec) => ec.id === et.id);
                  return (
                    <div
                      key={et.id}
                      className={`empresa-card-detail__dropdown-item empresa-card-detail__dropdown-item--etiqueta ${jaAdicionada ? 'empresa-card-detail__dropdown-item--ativa' : ''}`}
                    >
                      <button
                        type="button"
                        className="empresa-card-detail__etiqueta-toggle"
                        onClick={() => faixaRef.current.toggleEtiqueta(et, jaAdicionada)}
                      >
                        <span className={`empresa-card-detail__chip-mini empresa-card-detail__chip-mini--${et.cor || 'cinza'}`} />
                        <span>{et.nome}</span>
                        {jaAdicionada && <span className="empresa-card-detail__check">✓</span>}
                      </button>
                      <button
                        type="button"
                        className="empresa-card-detail__trash-btn"
                        onClick={(e) => faixaRef.current.excluirEtiqueta(et, e)}
                        title="Excluir etiqueta"
                      >
                        🗑
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
      <HubStripSep />
      <HubStripChipButton
        className="cfg-hub-btn--perigo"
        onClick={() => faixaRef.current.abrirExclusao()}
        title="Excluir empresa da carteira (pede confirmação)"
      >
        Excluir
      </HubStripChipButton>
    </div>
  );
}

function ConfigFaixaAvisos({
  certLabel,
  certCor,
  regimeLabel,
  regimeCor,
  municipio,
  anexosExibidos,
  cpsGeradoEm,
  cpsAssinadoEm,
}) {
  const itens = [];
  if (certLabel) {
    itens.push(
      <span key="cert" className={`empresa-card-detail__badge empresa-card-detail__badge--${certCor}`}>
        {certLabel}
      </span>
    );
  }
  itens.push(
    <span key="regime" className={`empresa-card-detail__badge empresa-card-detail__badge--${regimeCor}`}>
      {regimeLabel}
    </span>
  );
  if (municipio) {
    itens.push(
      <span key="estado" className="empresa-card-detail__badge empresa-card-detail__badge--rosa">
        {municipio}
      </span>
    );
  }
  anexosExibidos.forEach((a) => {
    itens.push(
      <span key={`anexo-${a}`} className="empresa-card-detail__badge empresa-card-detail__badge--roxo">
        ANEXO {a}
      </span>
    );
  });
  if (cpsGeradoEm) {
    itens.push(
      <span
        key="cps"
        className="empresa-card-detail__badge empresa-card-detail__badge--ok"
        title={`Gerado em ${new Date(cpsGeradoEm).toLocaleString('pt-BR')}`}
      >
        CPS gerado
      </span>
    );
  }
  if (cpsAssinadoEm) {
    itens.push(
      <span
        key="assinado"
        className="empresa-card-detail__badge empresa-card-detail__badge--info"
        title={`Assinado em ${new Date(cpsAssinadoEm).toLocaleString('pt-BR')}`}
      >
        Assinado
      </span>
    );
  }
  return (
    <div className="cfg-hub-avisos" aria-live="polite">
      {itens.map((item, i) => (
        <Fragment key={item.key}>
          {i > 0 && <HubStripSep />}
          {item}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * EmpresaCardDetail
 * Overlay estilo Trello: dados da empresa + comentários/notas à direita.
 * Header com etiquetas e botão Editar (dropdown para criar/gerenciar etiquetas).
 */
export default function EmpresaCardDetail({ cartao, onClose, onEtiquetasChange, onEmpresaExcluida, embedded = false, apenasComentarios = false, abrirQsaAoCarregar = false }) {
  const { showAlert, AlertDialog } = useAppAlert();
  const { modulos: tenantModulos, slug: tenantSlug, loading: tenantModulosLoading } = useTenantModulos();
  /** Três modelos de CPS só quando o escritório tem esse direito; os demais usam um modelo (cps_ci), sem seletor. */
  const cpsTresModelos = !tenantModulosLoading && tenantTemTresModelosCps(tenantSlug);
  const [empresa, setEmpresa] = useState(cartao);
  const [loading, setLoading] = useState(true);
  const [comentarios, setComentarios] = useState([]);
  const [comentariosLoading, setComentariosLoading] = useState(false);
  const [comentariosRecolhido, setComentariosRecolhido] = useState(() => {
    try {
      return localStorage.getItem('ci-hub-comentarios-recolhido') === '1';
    } catch {
      return false;
    }
  });
  const [obrigacoes, setObrigacoes] = useState([]);
  const [obrigacoesLoading, setObrigacoesLoading] = useState(false);
  const [declaracoesAgenda, setDeclaracoesAgenda] = useState([]);
  const [declaracoesAgendaLoading, setDeclaracoesAgendaLoading] = useState(false);
  const [abaDireita, setAbaDireita] = useState('obrigacoes'); // 'obrigacoes' | 'declaracoes'
  const [cpsModalOpen, setCpsModalOpen] = useState(false);
  const [distratoModalOpen, setDistratoModalOpen] = useState(false);
  const [cartaMigracaoOpen, setCartaMigracaoOpen] = useState(false);
  const [certModalOpen, setCertModalOpen] = useState(false);
  const [certStatus, setCertStatus] = useState(cartao?.certificado || { configurado: false });
  const [certLoading, setCertLoading] = useState(false);
  const [cpsMetaTick, setCpsMetaTick] = useState(0);
  const [editDropdownOpen, setEditDropdownOpen] = useState(false);
  const [etiquetasUser, setEtiquetasUser] = useState([]);
  const [criandoEtiqueta, setCriandoEtiqueta] = useState(false);
  const [novoNomeEtiqueta, setNovoNomeEtiqueta] = useState('');
  const [novaCorEtiqueta, setNovaCorEtiqueta] = useState('roxo');
  const [salvandoEtiqueta, setSalvandoEtiqueta] = useState(false);
  const [etiquetaParaExcluir, setEtiquetaParaExcluir] = useState(null);
  const [excluindoEtiqueta, setExcluindoEtiqueta] = useState(false);
  const [salvandoStatus, setSalvandoStatus] = useState(false);
  const [exclusaoAberta, setExclusaoAberta] = useState(false);
  const [excluindoEmpresa, setExcluindoEmpresa] = useState(false);
  const [solicitarAbrirQsa, setSolicitarAbrirQsa] = useState(0);
  const editRef = useRef(null);
  const faixaRef = useRef({});

  const cartaoId = cartao?.id;
  const ehCartaoEmpresa = !!cartao?.empresa_id;
  const empresaId = cartao?.empresa_id;

  const cpsMeta = useMemo(() => readCpsMeta(empresaId), [empresaId, cpsMetaTick]);

  function refreshCpsMeta() {
    setCpsMetaTick((t) => t + 1);
  }

  // Loader único dos detalhes da empresa (evita duplicar o fetch entre o efeito
  // de carga e o refresh do CPS). silent = refresh em background, sem spinner.
  const carregarEmpresaDetalhes = useCallback(async ({ silent = false } = {}) => {
    if (!empresaId) return;
    if (!silent) setLoading(true);
    try {
      const data = await contabilService.getEmpresaDetalhes(empresaId);
      setEmpresa(data);
    } catch (_) {
      if (!silent) setEmpresa(null);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [empresaId]);

  // Loader único dos comentários do cartão (efeito de carga + refresh pós-ação).
  const carregarComentarios = useCallback(async ({ withLoading = false } = {}) => {
    if (!cartaoId) return;
    if (withLoading) setComentariosLoading(true);
    try {
      const data = await contabilService.getComentariosCartao(cartaoId);
      setComentarios(Array.isArray(data) ? data : []);
    } catch (_) {
      if (withLoading) setComentarios([]);
    } finally {
      if (withLoading) setComentariosLoading(false);
    }
  }, [cartaoId]);

  function refreshEmpresaDetalhesCps() {
    carregarEmpresaDetalhes({ silent: true });
  }

  async function handleSaveEmpresa(draft) {
    if (!empresaId || !draft) return;
    try {
      const atualizada = await contabilService.updateEmpresa(empresaId, draft);
      setEmpresa(atualizada);
      onEtiquetasChange?.();
    } catch (err) {
      showAlert(err.message || 'Erro ao salvar dados da empresa.');
      throw err;
    }
  }

  async function confirmarExclusaoEmpresa() {
    if (!empresaId || excluindoEmpresa) return;
    setExcluindoEmpresa(true);
    try {
      await contabilService.deleteEmpresa(empresaId);
      setExclusaoAberta(false);
      notificarToast('Empresa excluída da carteira.');
      if (onEmpresaExcluida) await onEmpresaExcluida();
      else onClose?.();
    } catch (err) {
      notificarToast(err.message || 'Erro ao excluir empresa.', 'erro');
    } finally {
      setExcluindoEmpresa(false);
    }
  }

  // Vindo de outro módulo (ex.: MIT sem CPF do sócio): abre o QSA em edição e rola até ele.
  const qsaInicialAbertoRef = useRef(false);
  useEffect(() => {
    if (!abrirQsaAoCarregar || loading || !empresa?.id || qsaInicialAbertoRef.current) return;
    qsaInicialAbertoRef.current = true;
    setSolicitarAbrirQsa((n) => n + 1);
  }, [abrirQsaAoCarregar, loading, empresa?.id]);

  function handleIrCadastrarSocioDesdeCps() {
    setCpsModalOpen(false);
    setSolicitarAbrirQsa((n) => n + 1);
  }

  function handleSocioSalvoParaCps() {
    if (!empresaId || !readCpsReturnAfterSocio(empresaId)) return;
    setCpsModalOpen(true);
  }

  const etiquetasCartao = useMemo(
    () => cartao?.etiquetas_manuais || [],
    [cartao?.etiquetas_manuais],
  );
  const anexosExibidos = useMemo(() => {
    if (empresa?.anexos_simples_efetivos?.length) return empresa.anexos_simples_efetivos;
    return cartao?.anexos_simples || [];
  }, [empresa?.anexos_simples_efetivos, cartao?.anexos_simples]);

  useEffect(() => {
    if (!empresaId || !ehCartaoEmpresa) {
      setCertStatus({ configurado: false });
      return;
    }
    setCertLoading(true);
    contabilService
      .getCertificadoEmpresa(empresaId)
      .then((s) => setCertStatus(s || { configurado: false }))
      .catch(() => setCertStatus({ configurado: false }))
      .finally(() => setCertLoading(false));
  }, [empresaId, ehCartaoEmpresa]);

  useEffect(() => {
    if (editDropdownOpen) {
      contabilService.getEtiquetas()
        .then((list) => setEtiquetasUser(Array.isArray(list) ? list : []))
        .catch(() => setEtiquetasUser([]));
    }
  }, [editDropdownOpen]);

  function certificadoDisplayLabel() {
    if (!certStatus?.configurado) return null;
    if (certStatus.expirado) return 'Certificado expirado';
    if (certStatus.validoAte) {
      const d = new Date(certStatus.validoAte).toLocaleDateString('pt-BR', {
        month: '2-digit',
        year: 'numeric',
      });
      return `Certificado até ${d}`;
    }
    return 'Certificado ativo';
  }

  function certificadoBtnLabel() {
    if (certLoading) return 'Certificado…';
    if (!certStatus?.configurado) return '+ Certificado digital';
    return 'Certificado';
  }

  function certificadoChipCor() {
    if (certStatus?.expirado || certStatus?.venceEmBreve) return 'cert-warn';
    return 'cert';
  }

  function toggleComentariosRecolhido() {
    setComentariosRecolhido((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ci-hub-comentarios-recolhido', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  useEffect(() => {
    function handleClickOutside(e) {
      if (editRef.current && !editRef.current.contains(e.target)) setEditDropdownOpen(false);
    }
    if (editDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [editDropdownOpen]);

  async function handleCriarEtiqueta() {
    const nome = novoNomeEtiqueta.trim();
    if (!nome || salvandoEtiqueta) return;
    setSalvandoEtiqueta(true);
    try {
      const et = await contabilService.criarEtiqueta(nome, novaCorEtiqueta);
      setEtiquetasUser((prev) => [...prev, et]);
      await contabilService.adicionarEtiquetaCartao(cartaoId, et.id);
      onEtiquetasChange?.();
      setNovoNomeEtiqueta('');
      setCriandoEtiqueta(false);
    } catch (err) {
      showAlert(err.message || 'Erro ao criar etiqueta.');
    } finally {
      setSalvandoEtiqueta(false);
    }
  }

  async function handleToggleEtiquetaEmpresa(et, jaAdicionada) {
    try {
      if (jaAdicionada) {
        await contabilService.removerEtiquetaCartao(cartaoId, et.id);
      } else {
        await contabilService.adicionarEtiquetaCartao(cartaoId, et.id);
      }
      onEtiquetasChange?.();
    } catch (err) {
      showAlert(err.message || 'Erro ao alterar etiqueta.');
    }
  }

  function abrirModalExcluirEtiqueta(et, e) {
    e?.stopPropagation?.();
    e?.preventDefault?.();
    setEtiquetaParaExcluir(et);
  }

  async function confirmarExcluirEtiqueta() {
    if (!etiquetaParaExcluir || excluindoEtiqueta) return;
    setExcluindoEtiqueta(true);
    try {
      await contabilService.excluirEtiqueta(etiquetaParaExcluir.id);
      setEtiquetasUser((prev) => prev.filter((x) => x.id !== etiquetaParaExcluir.id));
      onEtiquetasChange?.();
      setEtiquetaParaExcluir(null);
    } catch (err) {
      showAlert(err.message || 'Erro ao excluir etiqueta.');
    } finally {
      setExcluindoEtiqueta(false);
    }
  }

  useEffect(() => {
    if (!cartaoId) return;
    if (!ehCartaoEmpresa) {
      setEmpresa(null);
      setLoading(false);
      return;
    }
    setEmpresa(cartao);
    carregarEmpresaDetalhes();
  }, [cartaoId, ehCartaoEmpresa, empresaId, carregarEmpresaDetalhes]);

  useEffect(() => {
    carregarComentarios({ withLoading: true });
  }, [cartaoId, carregarComentarios]);

  useEffect(() => {
    if (!cartaoId || !ehCartaoEmpresa) return;
    setObrigacoesLoading(true);
    contabilService.getObrigacoesEmpresa(empresaId)
      .then((data) => setObrigacoes(Array.isArray(data) ? data : []))
      .catch(() => setObrigacoes([]))
      .finally(() => setObrigacoesLoading(false));
  }, [cartaoId, ehCartaoEmpresa, empresaId]);

  useEffect(() => {
    if (!ehCartaoEmpresa) return;
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    setDeclaracoesAgendaLoading(true);
    contabilService.getAgendaMes(year, month, 'declaracoes')
      .then((res) => setDeclaracoesAgenda(Array.isArray(res?.obrigacoes) ? res.obrigacoes : []))
      .catch(() => setDeclaracoesAgenda([]))
      .finally(() => setDeclaracoesAgendaLoading(false));
  }, [ehCartaoEmpresa]);

  function refreshComentarios() {
    carregarComentarios();
  }

  const dadosFaixa = empresa || cartao;
  const regimeKey = dadosFaixa?.regime_tributario || 'lucro_presumido';
  const regimeLabel = REGIME_LABEL[regimeKey] || regimeKey;
  const regimeCor = REGIME_COR[regimeKey] || 'cinza';
  const municipio = dadosFaixa?.municipio ? String(dadosFaixa.municipio).toUpperCase() : null;
  const statusCliente = empresa?.status_cliente || cartao?.status_cliente || 'ativo';
  const certLabel = (!certLoading && certStatus?.configurado) ? certificadoDisplayLabel() : null;
  const certCor = certificadoChipCor();

  faixaRef.current = {
    abrirCps: () => {
      setDistratoModalOpen(false);
      setCartaMigracaoOpen(false);
      setCpsModalOpen(true);
    },
    abrirDistrato: () => {
      setCpsModalOpen(false);
      setCartaMigracaoOpen(false);
      setDistratoModalOpen(true);
    },
    abrirCarta: () => {
      setCpsModalOpen(false);
      setDistratoModalOpen(false);
      setCartaMigracaoOpen(true);
    },
    abrirCertificado: () => setCertModalOpen(true),
    abrirExclusao: () => setExclusaoAberta(true),
    mudarStatus: async (status) => {
      setSalvandoStatus(true);
      try {
        const atualizada = await contabilService.updateEmpresa(empresaId, { status_cliente: status });
        setEmpresa(atualizada);
        onEtiquetasChange?.();
        notificarToast('Status do cliente atualizado.');
      } catch (err) {
        notificarToast(err.message || 'Erro ao atualizar status.', 'erro');
      } finally {
        setSalvandoStatus(false);
      }
    },
    toggleEtiquetas: () => setEditDropdownOpen((o) => !o),
    iniciarCriarEtiqueta: () => setCriandoEtiqueta(true),
    setNomeEtiqueta: setNovoNomeEtiqueta,
    setCorEtiqueta: setNovaCorEtiqueta,
    cancelarCriarEtiqueta: () => {
      setCriandoEtiqueta(false);
      setNovoNomeEtiqueta('');
    },
    criarEtiqueta: handleCriarEtiqueta,
    toggleEtiqueta: handleToggleEtiquetaEmpresa,
    excluirEtiqueta: abrirModalExcluirEtiqueta,
  };

  const stripLeading = useMemo(() => {
    if (!embedded || !ehCartaoEmpresa) return null;
    return (
      <ConfigFaixaAvisos
        certLabel={certLabel}
        certCor={certCor}
        regimeLabel={regimeLabel}
        regimeCor={regimeCor}
        municipio={municipio}
        anexosExibidos={anexosExibidos}
        cpsGeradoEm={cpsMeta?.generatedAt || null}
        cpsAssinadoEm={cpsMeta?.signedAt || null}
      />
    );
  }, [
    embedded,
    ehCartaoEmpresa,
    certLabel,
    certCor,
    regimeLabel,
    regimeCor,
    municipio,
    anexosExibidos,
    cpsMeta,
  ]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !ehCartaoEmpresa) return null;
    return (
      <ConfigFaixaControles
        faixaRef={faixaRef}
        editRef={editRef}
        salvandoStatus={salvandoStatus}
        statusCliente={statusCliente}
        editDropdownOpen={editDropdownOpen}
        criandoEtiqueta={criandoEtiqueta}
        novoNomeEtiqueta={novoNomeEtiqueta}
        novaCorEtiqueta={novaCorEtiqueta}
        salvandoEtiqueta={salvandoEtiqueta}
        etiquetasUser={etiquetasUser}
        etiquetasCartao={etiquetasCartao}
        certLoading={certLoading}
      />
    );
  }, [
    embedded,
    ehCartaoEmpresa,
    certLoading,
    salvandoStatus,
    statusCliente,
    editDropdownOpen,
    criandoEtiqueta,
    novoNomeEtiqueta,
    novaCorEtiqueta,
    salvandoEtiqueta,
    etiquetasUser,
    etiquetasCartao,
  ]);

  useRegisterHubModuleStrip(embedded && ehCartaoEmpresa, stripLeading, stripTrailing);

  useEffect(() => {
    const executar = (acao) => {
      const faixa = faixaRef.current;
      if (!faixa || !acao) return;
      if (acao === 'cps') faixa.abrirCps();
      if (acao === 'distrato') faixa.abrirDistrato();
      if (acao === 'carta') faixa.abrirCarta();
      if (acao === 'certificado') faixa.abrirCertificado();
      if (acao === 'etiquetas') faixa.toggleEtiquetas();
      if (acao === 'status') document.getElementById('cfg-hub-status')?.focus();
    };
    const onAcao = (event) => executar(event.detail);
    window.addEventListener('ci-empresa-acao', onAcao);
    let pendente = '';
    try { pendente = sessionStorage.getItem('ci-empresa-acao') || ''; } catch (_) {}
    if (pendente) {
      try { sessionStorage.removeItem('ci-empresa-acao'); } catch (_) {}
      executar(pendente);
    }
    return () => window.removeEventListener('ci-empresa-acao', onAcao);
  }, [empresaId]);

  if (!cartao) return null;

  const titulo = ehCartaoEmpresa
    ? (empresa?.nome_fantasia || empresa?.razao_social || cartao?.nome_fantasia || cartao?.razao_social || 'Detalhes')
    : (cartao?.titulo || 'Cartão');

  return (
    <>
    <div
      className={`empresa-card-detail-overlay${embedded ? ' empresa-card-detail-overlay--embedded' : ''}${embedded && (cpsModalOpen || distratoModalOpen || cartaMigracaoOpen) ? ' empresa-card-detail-overlay--doc' : ''}`}
      onClick={embedded ? undefined : onClose}
    >
      <div
        className={`empresa-card-detail${embedded ? ' empresa-card-detail--embedded' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {!embedded && (
        <header className="empresa-card-detail__header">
          <div className="empresa-card-detail__header-row">
            <div className="empresa-card-detail__header-group empresa-card-detail__header-group--nome">
              <h2 className="empresa-card-detail__titulo">{titulo}</h2>
              {!embedded && (
                <button type="button" className="empresa-card-detail__fechar" onClick={onClose} aria-label="Fechar">
                  ×
                </button>
              )}
            </div>

            {ehCartaoEmpresa && (
              <>
                <span className="empresa-card-detail__header-sep" aria-hidden="true" />

                <div className="empresa-card-detail__header-group empresa-card-detail__header-group--btns">
                  <button type="button" className="ui-btn-primary" onClick={() => setCpsModalOpen(true)}>
                    Gerar CPS
                  </button>
                  <button type="button" className="ui-btn-ghost" onClick={() => setDistratoModalOpen(true)}>
                    Gerar distrato
                  </button>
                  <button type="button" className="ui-btn-ghost" onClick={() => setCartaMigracaoOpen(true)}>
                    Carta documentação
                  </button>
                  <button
                    type="button"
                    className={`ui-btn-ghost${certStatus?.configurado && (certStatus.expirado || certStatus.cnpjOk === false) ? ' empresa-card-detail__btn-warn' : ''}`}
                    disabled={certLoading}
                    title="Enviar ou substituir o certificado digital A1 (.pfx)"
                    onClick={() => setCertModalOpen(true)}
                  >
                    {certificadoBtnLabel()}
                  </button>
                  <select
                    className="ui-input empresa-card-detail__status-cliente"
                    aria-label="Status do cliente"
                    title="Status comercial do cliente na carteira"
                    value={empresa?.status_cliente || cartao?.status_cliente || 'ativo'}
                    disabled={salvandoStatus}
                    aria-busy={salvandoStatus}
                    onChange={async (e) => {
                      const status = e.target.value;
                      setSalvandoStatus(true);
                      try {
                        const atualizada = await contabilService.updateEmpresa(empresaId, { status_cliente: status });
                        setEmpresa(atualizada);
                        onEtiquetasChange?.();
                        notificarToast('Status do cliente atualizado.');
                      } catch (err) {
                        notificarToast(err.message || 'Erro ao atualizar status.', 'erro');
                      } finally {
                        setSalvandoStatus(false);
                      }
                    }}
                  >
                    <option value="ativo">{salvandoStatus ? 'Salvando status…' : 'Status do cliente: Ativo'}</option>
                    <option value="inativo">{salvandoStatus ? 'Salvando status…' : 'Status do cliente: Inativo'}</option>
                    <option value="inadimplente">{salvandoStatus ? 'Salvando status…' : 'Status do cliente: Inadimplente'}</option>
                  </select>
                </div>

                <span className="empresa-card-detail__header-sep" aria-hidden="true" />

                <div className="empresa-card-detail__header-group empresa-card-detail__header-group--info" aria-live="polite">
                  {!certLoading && certStatus?.configurado && certificadoDisplayLabel() && (
                    <span className={`empresa-card-detail__badge empresa-card-detail__badge--${certificadoChipCor()}`}>
                      {certificadoDisplayLabel()}
                    </span>
                  )}
                  <span className={`empresa-card-detail__badge empresa-card-detail__badge--${regimeCor}`}>{regimeLabel}</span>
                  {municipio && (
                    <span className="empresa-card-detail__badge empresa-card-detail__badge--rosa">{municipio}</span>
                  )}
                  {anexosExibidos.map((a) => (
                    <span key={`anexo-${a}`} className="empresa-card-detail__badge empresa-card-detail__badge--roxo">ANEXO {a}</span>
                  ))}
                  {cpsMeta?.generatedAt && (
                    <span
                      className="empresa-card-detail__badge empresa-card-detail__badge--ok"
                      title={`Gerado em ${new Date(cpsMeta.generatedAt).toLocaleString('pt-BR')}`}
                    >
                      CPS gerado
                    </span>
                  )}
                  {cpsMeta?.signedAt && (
                    <span
                      className="empresa-card-detail__badge empresa-card-detail__badge--info"
                      title={`Assinado em ${new Date(cpsMeta.signedAt).toLocaleString('pt-BR')}`}
                    >
                      Assinado
                    </span>
                  )}
                </div>

                <span className="empresa-card-detail__header-sep" aria-hidden="true" />

                <div className="empresa-card-detail__header-group empresa-card-detail__header-group--etiquetas">
                  {etiquetasCartao.map((et) => (
                    <span key={et.id} className={`empresa-card-detail__badge empresa-card-detail__badge--${et.cor || 'cinza'}`}>{et.nome}</span>
                  ))}
                  <div className="empresa-card-detail__dropdown-wrap" ref={editRef}>
                    <button
                      type="button"
                      className="ui-btn-ghost"
                      onClick={() => setEditDropdownOpen((o) => !o)}
                      title="Gerenciar etiquetas do cartão"
                    >
                      Etiquetas
                    </button>
                    {editDropdownOpen && (
                      <div className="empresa-card-detail__dropdown">
                        <div className="empresa-card-detail__dropdown-section">
                          <button
                            type="button"
                            className="empresa-card-detail__dropdown-item"
                            onClick={() => setCriandoEtiqueta(true)}
                          >
                            + Criar etiqueta
                          </button>
                        </div>
                        {criandoEtiqueta && (
                          <div className="empresa-card-detail__dropdown-criar">
                            <input
                              type="text"
                              placeholder="Nome da etiqueta"
                              value={novoNomeEtiqueta}
                              onChange={(e) => setNovoNomeEtiqueta(e.target.value)}
                              className="empresa-card-detail__input-etiqueta"
                              autoFocus
                            />
                            <div className="empresa-card-detail__cores">
                              {CORES_ETIQUETA.map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  className={`empresa-card-detail__cor-btn empresa-card-detail__cor-btn--${c} ${novaCorEtiqueta === c ? 'empresa-card-detail__cor-btn--ativo' : ''}`}
                                  onClick={() => setNovaCorEtiqueta(c)}
                                  title={c}
                                />
                              ))}
                            </div>
                            <div className="empresa-card-detail__dropdown-criar-actions">
                              <button type="button" className="empresa-card-detail__btn-cancelar" onClick={() => { setCriandoEtiqueta(false); setNovoNomeEtiqueta(''); }}>Cancelar</button>
                              <button type="button" className="empresa-card-detail__btn-salvar" onClick={handleCriarEtiqueta} disabled={!novoNomeEtiqueta.trim() || salvandoEtiqueta}>
                                {salvandoEtiqueta ? 'Salvando...' : 'Criar'}
                              </button>
                            </div>
                          </div>
                        )}
                        <div className="empresa-card-detail__dropdown-section">
                          <span className="empresa-card-detail__dropdown-label">Etiquetas</span>
                          {etiquetasUser.length === 0 && !criandoEtiqueta ? (
                            <p className="empresa-card-detail__dropdown-vazio">Nenhuma etiqueta. Crie uma acima.</p>
                          ) : (
                            etiquetasUser.map((et) => {
                              const jaAdicionada = etiquetasCartao.some((ec) => ec.id === et.id);
                              return (
                                <div
                                  key={et.id}
                                  className={`empresa-card-detail__dropdown-item empresa-card-detail__dropdown-item--etiqueta ${jaAdicionada ? 'empresa-card-detail__dropdown-item--ativa' : ''}`}
                                >
                                  <button
                                    type="button"
                                    className="empresa-card-detail__etiqueta-toggle"
                                    onClick={() => handleToggleEtiquetaEmpresa(et, jaAdicionada)}
                                  >
                                    <span className={`empresa-card-detail__chip-mini empresa-card-detail__chip-mini--${et.cor || 'cinza'}`} />
                                    <span>{et.nome}</span>
                                    {jaAdicionada && <span className="empresa-card-detail__check">✓</span>}
                                  </button>
                                  <button
                                    type="button"
                                    className="empresa-card-detail__trash-btn"
                                    onClick={(e) => abrirModalExcluirEtiqueta(et, e)}
                                    title="Excluir etiqueta"
                                  >
                                    🗑
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </header>
        )}
        <div
          className={`empresa-card-detail__body${
            comentariosRecolhido && apenasComentarios
              ? ' empresa-card-detail__body--comentarios-recolhidos'
              : ''
          }`}
        >
          <div className="empresa-card-detail__esquerda ui-scroll-y">
            {ehCartaoEmpresa && (
              <>
                <DadosEmpresaPanel
                  empresa={empresa}
                  loading={loading}
                  onSave={handleSaveEmpresa}
                  solicitarAbrirQsa={solicitarAbrirQsa}
                  onSocioSalvo={handleSocioSalvoParaCps}
                  painelExtra={!loading && empresa ? (
                    <EmpresaAnexosSnPanel
                      empresaId={empresaId}
                      empresa={empresa}
                      onSaved={(atualizada) => {
                        setEmpresa(atualizada);
                        onEtiquetasChange?.();
                      }}
                    />
                  ) : null}
                />
              </>
            )}
            {!ehCartaoEmpresa && (
              <div className="cadastro-form cadastro-form--dados" style={{ padding: 24 }}>
                <p className="cadastro-page__subtitle">Cartão sem empresa vinculada. Use comentários e etiquetas para organizar.</p>
              </div>
            )}
          </div>
          <div
            className={`empresa-card-detail__direita${
              comentariosRecolhido && apenasComentarios
                ? ' empresa-card-detail__direita--recolhida'
                : ''
            }`}
          >
            {ehCartaoEmpresa && !apenasComentarios && (
              <>
                <div className="empresa-card-detail__abas">
                  <button
                    type="button"
                    className={`empresa-card-detail__aba ${abaDireita === 'obrigacoes' ? 'empresa-card-detail__aba--ativa' : ''}`}
                    onClick={() => setAbaDireita('obrigacoes')}
                  >
                    Obrigações acessórias
                  </button>
                  <button
                    type="button"
                    className={`empresa-card-detail__aba ${abaDireita === 'declaracoes' ? 'empresa-card-detail__aba--ativa' : ''}`}
                    onClick={() => setAbaDireita('declaracoes')}
                  >
                    Declarações do mês
                  </button>
                </div>
                <div className="empresa-card-detail__conteudo-aba">
                  {abaDireita === 'obrigacoes' && (
                    <SecaoObrigacoes obrigacoes={obrigacoes} loading={obrigacoesLoading} />
                  )}
                  {abaDireita === 'declaracoes' && (
                    <SecaoDeclaracoes
                      declaracoes={declaracoesAgenda}
                      loading={declaracoesAgendaLoading}
                      regimeEmpresa={dadosFaixa?.regime_tributario}
                      mesAnoLabel={(() => {
                        const now = new Date();
                        const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
                        return `${meses[now.getMonth()]} ${now.getFullYear()}`;
                      })()}
                    />
                  )}
                </div>
              </>
            )}
            <SecaoComentarios
              cartaoId={cartaoId}
              comentarios={comentarios}
              loading={comentariosLoading}
              onRefresh={refreshComentarios}
              recolhido={comentariosRecolhido}
              onToggleRecolher={toggleComentariosRecolhido}
            />
          </div>
        </div>
      </div>
        {cpsModalOpen && ehCartaoEmpresa && empresaId ? (
          <CpsModals
            open={cpsModalOpen}
            onClose={() => setCpsModalOpen(false)}
            empresa={empresa}
            empresaId={empresaId}
            onMetaChange={refreshCpsMeta}
            onPersistedSnapshot={refreshEmpresaDetalhesCps}
            onIrCadastrarSocio={handleIrCadastrarSocioDesdeCps}
            varianteFixa={cpsTresModelos ? null : 'cps_ci'}
            honorariosLivres={!cpsTresModelos}
            embutido={embedded}
          />
        ) : null}
        {distratoModalOpen && ehCartaoEmpresa && empresaId ? (
          <DistratoModals
            open={distratoModalOpen}
            onClose={() => setDistratoModalOpen(false)}
            empresa={empresa}
            empresaId={empresaId}
            embutido={embedded}
          />
        ) : null}
        {cartaMigracaoOpen && ehCartaoEmpresa && empresaId ? (
          <CartaMigracaoModals
            open={cartaMigracaoOpen}
            onClose={() => setCartaMigracaoOpen(false)}
            empresa={empresa}
            empresaId={empresaId}
            embutido={embedded}
          />
        ) : null}
      {etiquetaParaExcluir && (
        <div
          className="empresa-card-detail__confirm-overlay"
          onClick={() => !excluindoEtiqueta && setEtiquetaParaExcluir(null)}
        >
          <div
            className="empresa-card-detail__confirm-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="empresa-card-detail__confirm-titulo">Excluir etiqueta</h3>
            <p className="empresa-card-detail__confirm-texto">
              Excluir a etiqueta &quot;{etiquetaParaExcluir.nome}&quot;? Será removida de todos os cartões.
            </p>
            <div className="empresa-card-detail__confirm-botoes">
              <button
                type="button"
                className="empresa-card-detail__confirm-btn empresa-card-detail__confirm-btn--cancelar"
                onClick={() => setEtiquetaParaExcluir(null)}
                disabled={excluindoEtiqueta}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="empresa-card-detail__confirm-btn empresa-card-detail__confirm-btn--excluir"
                onClick={confirmarExcluirEtiqueta}
                disabled={excluindoEtiqueta}
              >
                {excluindoEtiqueta ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      <DeleteModal
        item={exclusaoAberta ? cartao : null}
        loading={excluindoEmpresa}
        onCancel={() => { if (!excluindoEmpresa) setExclusaoAberta(false); }}
        onConfirm={confirmarExclusaoEmpresa}
      />
    </div>
    {certModalOpen && ehCartaoEmpresa && empresaId ? (
      <CertificadoModal
        open={certModalOpen}
        onClose={() => setCertModalOpen(false)}
        empresaId={empresaId}
        statusInicial={certStatus}
        onSaved={(s) => {
          setCertStatus(s || { configurado: false });
          onEtiquetasChange?.();
        }}
      />
    ) : null}
    {AlertDialog}
    </>
  );
}
