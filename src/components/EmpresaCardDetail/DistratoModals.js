'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import contabilService from '@/services/contabilService';
import { FiscalToolbar, FiscalToolbarActions } from '@/components/Fiscal/FiscalToolbar';
import './CpsModals.css';

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function formatCpf(v) {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length !== 11) return v || '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function pickSocio(empresa) {
  const qsa = empresa?.qsa;
  if (!Array.isArray(qsa) || qsa.length === 0) {
    return { nome: '', cpf: '', qualificacao: 'empresário(a)' };
  }
  const s = qsa[0];
  const cpfRaw = s.cnpj_cpf_do_socio || '';
  const cpf = onlyDigits(cpfRaw).length === 11 ? formatCpf(cpfRaw) : '';
  return {
    nome: (s.nome_socio || '').trim(),
    cpf,
    qualificacao: (s.qualificacao_socio || 'empresário(a)').trim() || 'empresário(a)',
  };
}

function isoLocalToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Distrato entre a empresa (cliente) e o contador anterior. O cliente envia o PDF ao contador anterior.
 */
export default function DistratoModals({ open, onClose, empresa, empresaId, embutido = false }) {
  const [antigoNome, setAntigoNome] = useState('');
  const [antigoCrc, setAntigoCrc] = useState('');
  const [antigoEndereco, setAntigoEndereco] = useState('');
  const [antigoCnpj, setAntigoCnpj] = useState('');
  const [antigoCpf, setAntigoCpf] = useState('');
  const [contratoAnteriorData, setContratoAnteriorData] = useState('');
  const [prazoEntregaDias, setPrazoEntregaDias] = useState('60');
  const [dataAssinatura, setDataAssinatura] = useState('');
  const [repNome, setRepNome] = useState('');
  const [repCpf, setRepCpf] = useState('');
  const [repQual, setRepQual] = useState('empresário(a)');
  const [obsServicos, setObsServicos] = useState('');
  const [obsAcessorias, setObsAcessorias] = useState('');
  const [texto, setTexto] = useState('');
  const [editRaw, setEditRaw] = useState(false);
  const [loadingGerar, setLoadingGerar] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [erro, setErro] = useState(null);
  const [mounted, setMounted] = useState(false);
  const initRef = useRef(null);

  const socioDefault = useMemo(() => (empresa ? pickSocio(empresa) : null), [empresa]);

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
    const hoje = isoLocalToday();
    setDataAssinatura(hoje);
    if (socioDefault) {
      setRepNome(socioDefault.nome || '');
      setRepCpf(socioDefault.cpf || '');
      setRepQual(socioDefault.qualificacao || 'empresário(a)');
    }
  }, [open, empresaId, socioDefault]);

  function buildPayload() {
    return {
      empresa_id: empresaId,
      antigo_nome_razao: antigoNome.trim(),
      antigo_crc: antigoCrc.trim(),
      antigo_endereco: antigoEndereco.trim(),
      antigo_cnpj: antigoCnpj.trim(),
      antigo_cpf: antigoCpf.trim(),
      contrato_anterior_data: contratoAnteriorData.trim(),
      prazo_entrega_dias: prazoEntregaDias.trim(),
      data_assinatura_distrato: dataAssinatura.trim() || undefined,
      representante_nome: repNome.trim(),
      representante_cpf: repCpf.trim(),
      representante_qualificacao: repQual.trim(),
      observacoes_servicos: obsServicos.trim(),
      obrigacoes_acessorias_obs: obsAcessorias.trim(),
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
      const res = await contabilService.gerarDistratoPreview(buildPayload());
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
      const blob = await contabilService.gerarDistratoPdf({
        ...buildPayload(),
        contract_text: texto,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Distrato-${empresaId}-${new Date().toISOString().slice(0, 10)}.pdf`;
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
        aria-labelledby="distrato-split-title"
        onClick={(e) => e.stopPropagation()}
      >
        {embutido ? (
          <FiscalToolbar className="sn-view-toolbar cps-doc-faixa">
            <span className="sn-view-toolbar__title" id="distrato-split-title">Gerar distrato</span>
            <FiscalToolbarActions>
              <button type="button" className="fis-btn fis-btn--ghost" onClick={handleFechar}>
                Voltar
              </button>
            </FiscalToolbarActions>
          </FiscalToolbar>
        ) : (
        <header className="cps-modals-split__topbar">
          <div className="cps-modals-split__topbar-text">
            <h2 id="distrato-split-title">Gerar distrato (contador anterior)</h2>
            <p>
              Documento apenas entre a <strong>empresa</strong> e o <strong>contador que sai</strong>. Vocês geram o
              PDF e entregam ao cliente para ele encaminhar ao escritório anterior — sem dados do novo contador aqui.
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
                <span className="cps-m-label">Contador / escritório anterior</span>
                <input
                  className="cps-m-input"
                  placeholder="Nome completo ou razão social"
                  value={antigoNome}
                  onChange={(e) => setAntigoNome(e.target.value)}
                />
                <div className="cps-m-input-row cps-m-input-row--labeled" style={{ marginTop: 8 }}>
                  <div className="cps-m-cell">
                    <span className="cps-m-field-sublabel">CRC (obrigatório)</span>
                    <input
                      className="cps-m-input"
                      placeholder="Ex.: SP-123456/O-1"
                      value={antigoCrc}
                      onChange={(e) => setAntigoCrc(e.target.value)}
                    />
                  </div>
                </div>
                <textarea
                  className="cps-m-input"
                  style={{ marginTop: 8, minHeight: 72, resize: 'vertical' }}
                  placeholder="Endereço completo do escritório anterior"
                  value={antigoEndereco}
                  onChange={(e) => setAntigoEndereco(e.target.value)}
                />
                <div className="cps-m-input-row cps-m-input-row--labeled" style={{ marginTop: 8 }}>
                  <div className="cps-m-cell">
                    <span className="cps-m-field-sublabel">CNPJ do escritório (opcional)</span>
                    <input
                      className="cps-m-input"
                      placeholder="Se for pessoa jurídica"
                      value={antigoCnpj}
                      onChange={(e) => setAntigoCnpj(e.target.value)}
                    />
                  </div>
                  <div className="cps-m-cell">
                    <span className="cps-m-field-sublabel">CPF (opcional)</span>
                    <input
                      className="cps-m-input"
                      placeholder="Se atuar como PF"
                      value={antigoCpf}
                      onChange={(e) => setAntigoCpf(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="cps-m-field">
                <span className="cps-m-label">Contrato anterior</span>
                <input
                  className="cps-m-input"
                  placeholder="Data ou referência (ex.: 12/06/2018 ou por extenso)"
                  value={contratoAnteriorData}
                  onChange={(e) => setContratoAnteriorData(e.target.value)}
                />
              </div>

              <div className="cps-m-field cps-m-field--vigencia">
                <span className="cps-m-label">Prazos e assinatura</span>
                <div className="cps-m-input-row cps-m-input-row--labeled">
                  <div className="cps-m-cell">
                    <span className="cps-m-field-sublabel">Dias para entrega de documentos (art. 9º)</span>
                    <input
                      type="text"
                      className="cps-m-input"
                      inputMode="numeric"
                      value={prazoEntregaDias}
                      onChange={(e) => setPrazoEntregaDias(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    />
                  </div>
                  <div className="cps-m-cell">
                    <span className="cps-m-field-sublabel">Data no rodapé do distrato</span>
                    <input
                      type="date"
                      className="cps-m-input cps-m-input--date"
                      value={dataAssinatura}
                      onChange={(e) => setDataAssinatura(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="cps-m-field">
                <span className="cps-m-label">Representante da empresa (contratante)</span>
                <input
                  className="cps-m-input"
                  placeholder="Nome"
                  value={repNome}
                  onChange={(e) => setRepNome(e.target.value)}
                />
                <div className="cps-m-input-row" style={{ marginTop: 8 }}>
                  <input
                    className="cps-m-input"
                    placeholder="CPF"
                    value={repCpf}
                    onChange={(e) => setRepCpf(e.target.value)}
                  />
                  <input
                    className="cps-m-input"
                    placeholder="Qualificação"
                    value={repQual}
                    onChange={(e) => setRepQual(e.target.value)}
                  />
                </div>
              </div>

              <div className="cps-m-field">
                <span className="cps-m-label">Observações opcionais</span>
                <textarea
                  className="cps-m-input"
                  style={{ minHeight: 64, resize: 'vertical' }}
                  placeholder="Serviços executados até quando (contábil, fiscal, folha…)"
                  value={obsServicos}
                  onChange={(e) => setObsServicos(e.target.value)}
                />
                <textarea
                  className="cps-m-input"
                  style={{ marginTop: 8, minHeight: 64, resize: 'vertical' }}
                  placeholder="Obrigações acessórias / competências combinadas (lista livre)"
                  value={obsAcessorias}
                  onChange={(e) => setObsAcessorias(e.target.value)}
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

          <section className="cps-modals-split__right" aria-label="Prévia do distrato">
            <div className="cps-modals-split__preview-toolbar">
              <div className="cps-modals-split__preview-toolbar-text">
                <span className="cps-modals-split__preview-title">Prévia do distrato</span>
                <span className="cps-modals-split__preview-hint">Texto aproximado do PDF</span>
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
                    Preencha o contador anterior e clique em <strong>Atualizar prévia</strong>.
                  </p>
                </div>
              ) : loadingGerar && !texto.trim() ? (
                <div className="cps-modals-doc-empty">
                  <div className="cps-m-spinner" />
                  <p className="cps-modals-doc-empty__text">Gerando texto…</p>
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
                        aria-label="Texto integral do distrato"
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
