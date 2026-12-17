'use client';

import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import contabilService from '@/services/contabilService';
import { FiscalToolbar, FiscalToolbarActions } from '@/components/Fiscal/FiscalToolbar';
import { plataforma } from '@/lib/plataforma';
import './CpsModals.css';

const emailPadrao = plataforma.email || '';

function isoLocalToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Carta padrão para o cliente encaminhar ao contador anterior, pedindo documentação
 * e cópia para o e-mail de contato informado. Não substitui o distrato formal.
 */
export default function CartaMigracaoModals({ open, onClose, empresa, empresaId, embutido = false }) {
  const [localCidade, setLocalCidade] = useState('');
  const [dataCarta, setDataCarta] = useState('');
  const [incluirEmpresa, setIncluirEmpresa] = useState(false);
  const [emailContato, setEmailContato] = useState(emailPadrao);
  const [observacao, setObservacao] = useState('');
  const [texto, setTexto] = useState('');
  const [editRaw, setEditRaw] = useState(false);
  const [loadingGerar, setLoadingGerar] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [erro, setErro] = useState(null);
  const [mounted, setMounted] = useState(false);
  const initRef = useRef(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    initRef.current = null;
    setTexto('');
    setEditRaw(false);
    setErro(null);
  }, [open, empresaId]);

  useEffect(() => {
    if (!open || !empresaId || initRef.current === empresaId) return;
    initRef.current = empresaId;
    setDataCarta(isoLocalToday());
    setEmailContato(emailPadrao);
    const mun = (empresa?.municipio || '').trim();
    const uf = (empresa?.uf || '').trim();
    if (mun && uf) setLocalCidade(`${mun}/${uf}`);
    else if (mun) setLocalCidade(mun);
  }, [open, empresaId, empresa?.municipio, empresa?.uf]);

  function buildPayload() {
    return {
      empresa_id: empresaId,
      local_cidade: localCidade.trim(),
      data_carta: dataCarta.trim() || undefined,
      incluir_identificacao_empresa: incluirEmpresa,
      email_contato: emailContato.trim() || emailPadrao,
      observacao_livre: observacao.trim(),
    };
  }

  function handleFechar() {
    onClose?.();
  }

  async function handleAtualizarPrevia() {
    if (!empresaId) return;
    setErro(null);
    setLoadingGerar(true);
    try {
      const res = await contabilService.gerarCartaMigracaoPreview(buildPayload());
      setTexto(res.text || '');
      setEditRaw(false);
    } catch (e) {
      setErro(e.message || 'Erro ao gerar prévia.');
    } finally {
      setLoadingGerar(false);
    }
  }

  async function handlePdf() {
    if (!empresaId || !texto.trim()) return;
    setErro(null);
    setLoadingPdf(true);
    try {
      const blob = await contabilService.gerarCartaMigracaoPdf({
        ...buildPayload(),
        contract_text: texto,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Carta-documentacao-${empresaId}-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e.message || 'Erro ao gerar PDF.');
    } finally {
      setLoadingPdf(false);
    }
  }

  if (!mounted || !open || !empresaId) return null;

  const nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social || 'Empresa';

  const ui = (
    <div
      className={`cps-modals-backdrop${embutido ? ' cps-modals-backdrop--embutido' : ''}`}
      role="presentation"
      onClick={embutido ? undefined : handleFechar}
    >
      <div
        className="cps-modals cps-modals-split"
        role="dialog"
        aria-labelledby="carta-migracao-title"
        onClick={(e) => e.stopPropagation()}
      >
        {embutido ? (
          <FiscalToolbar className="sn-view-toolbar cps-doc-faixa">
            <span className="sn-view-toolbar__title" id="carta-migracao-title">Carta documentação</span>
            <FiscalToolbarActions>
              <button type="button" className="fis-btn fis-btn--ghost" onClick={handleFechar}>
                Voltar
              </button>
            </FiscalToolbarActions>
          </FiscalToolbar>
        ) : (
        <header className="cps-modals-split__topbar">
          <div className="cps-modals-split__topbar-text">
            <h2 id="carta-migracao-title">Carta — documentação (contador anterior)</h2>
            <p>
              Modelo para o <strong>cliente</strong> enviar ao <strong>contador anterior</strong>, pedindo a
              documentação da empresa. O texto pede cópia ou comprovante
              {emailPadrao ? <> para <strong>{emailPadrao}</strong></> : ' para o e-mail informado abaixo'}. O{' '}
              <strong>distrato formal</strong> continua separado em &quot;Gerar distrato&quot;.
            </p>
          </div>
          <button type="button" className="cps-modals-btn--close" onClick={handleFechar} aria-label="Fechar">
            ×
          </button>
        </header>
        )}

        {erro ? (
          <div className="cps-modals-split__alert" role="alert">
            {erro}
          </div>
        ) : null}

        <div className="cps-modals-split__main">
          <aside className="cps-modals-split__left">
            <div className="cps-modals-split__left-scroll">
              <p className="cps-modals-split__empresa-tag" title={nomeEmpresa}>
                {nomeEmpresa}
              </p>

              <div className="cps-m-field">
                <span className="cps-m-label">Cabeçalho (local e data)</span>
                <input
                  className="cps-m-input"
                  placeholder="Cidade/UF (ex.: Caraguatatuba/SP)"
                  value={localCidade}
                  onChange={(e) => setLocalCidade(e.target.value)}
                />
                <input
                  type="date"
                  className="cps-m-input cps-m-input--date"
                  style={{ marginTop: 8 }}
                  value={dataCarta}
                  onChange={(e) => setDataCarta(e.target.value)}
                />
              </div>

              <div className="cps-m-field">
                <span className="cps-m-label">E-mail para envio de cópia / comprovação</span>
                <input
                  className="cps-m-input"
                  type="email"
                  value={emailContato}
                  onChange={(e) => setEmailContato(e.target.value)}
                  autoComplete="email"
                />
                <p className="cps-m-field-hint cps-m-field-hint--muted">
                  {emailPadrao
                    ? `Padrão: ${emailPadrao}. Pode alterar se necessário.`
                    : 'Informe o e-mail que recebe a cópia. Pode alterar antes de gerar.'}
                </p>
              </div>

              <div className="cps-m-field">
                <label className="cps-m-regime-opt" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={incluirEmpresa}
                    onChange={(e) => setIncluirEmpresa(e.target.checked)}
                  />
                  <span>Incluir razão social e CNPJ da empresa no texto (opcional)</span>
                </label>
              </div>

              <div className="cps-m-field">
                <span className="cps-m-label">Observações (opcional)</span>
                <textarea
                  className="cps-m-input"
                  style={{ minHeight: 72, resize: 'vertical' }}
                  placeholder="Prazo desejado, contato, etc."
                  value={observacao}
                  onChange={(e) => setObservacao(e.target.value)}
                />
              </div>
            </div>
            <footer className="cps-modals-split__left-foot">
              <button type="button" className="cps-modals-btn cps-modals-btn--ghost" onClick={handleFechar}>
                Fechar
              </button>
              <button
                type="button"
                className="cps-modals-btn cps-modals-btn--primary"
                onClick={handleAtualizarPrevia}
                disabled={loadingGerar}
              >
                {loadingGerar ? 'Gerando prévia...' : 'Atualizar prévia'}
              </button>
            </footer>
          </aside>

          <section className="cps-modals-split__right" aria-label="Prévia da carta">
            <div className="cps-modals-split__preview-toolbar">
              <div className="cps-modals-split__preview-toolbar-text">
                <span className="cps-modals-split__preview-title">Prévia da carta</span>
                <span className="cps-modals-split__preview-hint">Lista de documentos no corpo da carta</span>
              </div>
              <div className="cps-modals-split__preview-actions">
                <button
                  type="button"
                  className="cps-modals-btn cps-modals-btn--primary cps-modals-btn--export"
                  onClick={handlePdf}
                  disabled={loadingPdf || !texto.trim()}
                >
                  {loadingPdf ? 'Exportando...' : 'Exportar PDF'}
                </button>
              </div>
            </div>

            <div className="cps-modals-doc-wrap">
              {!texto.trim() && !loadingGerar ? (
                <div className="cps-modals-doc-empty">
                  <p className="cps-modals-doc-empty__title">Nenhuma prévia ainda</p>
                  <p className="cps-modals-doc-empty__text">
                    Clique em <strong>Atualizar prévia</strong> para montar a carta com o checklist.
                  </p>
                </div>
              ) : loadingGerar && !texto.trim() ? (
                <div className="cps-modals-doc-empty">
                  <div className="cps-m-spinner" />
                  <p className="cps-modals-doc-empty__text">Gerando…</p>
                </div>
              ) : (
                <div className="cps-modals-doc__chrome">
                  <div className="cps-modals-doc__paper">
                    {editRaw ? (
                      <textarea
                        className="cps-modals-doc__editor"
                        value={texto}
                        onChange={(e) => setTexto(e.target.value)}
                        spellCheck={false}
                        aria-label="Texto integral da carta"
                      />
                    ) : (
                      <pre className="cps-modals-doc__pre">{texto}</pre>
                    )}
                  </div>
                  <button
                    type="button"
                    className="cps-modals-doc__toggle-edit"
                    onClick={() => setEditRaw((v) => !v)}
                  >
                    {editRaw ? 'Só visualização' : 'Editar texto integral'}
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );

  if (embutido) return ui;
  return createPortal(ui, document.body);
}
