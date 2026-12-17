'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import contabilService from '@/services/contabilService';
import PgdasDefisForm, { validarRascunhoDefis } from '@/components/Fiscal/PgdasDefisForm';
import SincronizarReceitaButton from '@/components/Fiscal/SincronizarReceitaButton';
import { FiscalToolbar } from '@/components/Fiscal/FiscalToolbar';
import { contarPendentes } from '@/utils/defisPendentes';
import { notificarToast } from '@/components/Toast/Toast';

function formatDataHoraBr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 19).replace('T', ' ');
  return d.toLocaleString('pt-BR');
}

function baixarPdf(pdfBase64, nomeArquivo) {
  if (!pdfBase64) return;
  const a = document.createElement('a');
  a.href = `data:application/pdf;base64,${pdfBase64}`;
  a.download = nomeArquivo || 'defis.pdf';
  a.click();
}

function cloneRascunho(r) {
  if (!r) return null;
  return JSON.parse(JSON.stringify(r));
}

export default function PgdasDefisPanel({ empresaId, onErro = null }) {
  const [aba, setAba] = useState('consulta');
  const [ctx, setCtx] = useState(null);
  const [rascunho, setRascunho] = useState(null);
  const [resultadoTx, setResultadoTx] = useState(null);
  const [anoPreparar, setAnoPreparar] = useState(String(new Date().getFullYear() - 1));
  const [baixando, setBaixando] = useState('');
  const [loading, setLoading] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const [transmitindo, setTransmitindo] = useState(false);
  const [erro, setErro] = useState('');
  const [ultimaSync, setUltimaSync] = useState(null);
  const docsCacheRef = useRef({});

  const anosOpcoes = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 1 - i);

  const emitirErro = useCallback(
    (msg) => {
      setErro(msg || '');
      if (msg) onErro?.(msg);
    },
    [onErro]
  );

  const carregar = useCallback(async (sync = false) => {
    if (!empresaId) {
      setCtx(null);
      return;
    }
    setLoading(true);
    emitirErro('');
    try {
      const data = await contabilService.getPgdasDefis(empresaId, undefined, { sync });
      setCtx(data);
      if (sync) {
        const agora = new Date().toISOString();
        setUltimaSync(agora);
        try {
          localStorage.setItem(`defis-sync-${empresaId}`, agora);
        } catch {
          /* ignore */
        }
      }
    } catch (e) {
      setCtx(null);
      emitirErro(e.message || 'Erro ao consultar DEFIS.');
    } finally {
      setLoading(false);
    }
  }, [empresaId, emitirErro]);

  useEffect(() => {
    docsCacheRef.current = {};
    carregar();
  }, [carregar]);

  useEffect(() => {
    if (!empresaId) {
      setUltimaSync(null);
      return;
    }
    try {
      setUltimaSync(localStorage.getItem(`defis-sync-${empresaId}`) || null);
    } catch {
      setUltimaSync(null);
    }
  }, [empresaId]);

  async function baixarDocDefis(declaracao, tipo) {
    const id = declaracao.numeroDeclaracao;
    if (!id) return;
    const key = `${id}-${tipo}`;
    setBaixando(key);
    emitirErro('');
    try {
      if (!docsCacheRef.current[id]) {
        docsCacheRef.current[id] = await contabilService.getPgdasDefisDocumentos(empresaId, {
          numeroDeclaracao: id,
        });
      }
      const docs = docsCacheRef.current[id];
      const arquivo = tipo === 'recibo' ? docs.recibo : docs.declaracao;
      if (!arquivo?.pdf) {
        emitirErro(`${tipo === 'recibo' ? 'Recibo' : 'Declaração'} não disponível.`);
        return;
      }
      const nome =
        arquivo.nomeArquivo ||
        `defis-${tipo}-${declaracao.anoCalendario || id}.${tipo === 'recibo' ? 'recibo' : 'declaracao'}.pdf`;
      baixarPdf(arquivo.pdf, nome);
    } catch (e) {
      emitirErro(e.message || 'Erro ao baixar PDF.');
    } finally {
      setBaixando('');
    }
  }

  async function gerarRascunho() {
    setPreparando(true);
    emitirErro('');
    setResultadoTx(null);
    try {
      const data = await contabilService.prepararPgdasDefis(empresaId, anoPreparar);
      setRascunho(cloneRascunho(data.rascunho));
    } catch (e) {
      emitirErro(e.message || 'Erro ao preparar DEFIS.');
    } finally {
      setPreparando(false);
    }
  }

  async function transmitir() {
    if (!rascunho) return;
    const errosVal = validarRascunhoDefis(rascunho);
    if (errosVal.length) return;

    const ok = window.confirm(
      `Transmitir DEFIS do ano-calendário ${rascunho.ano}? Esta ação não pode ser desfeita neste painel.`
    );
    if (!ok) return;

    setTransmitindo(true);
    emitirErro('');
    try {
      const resp = await contabilService.transmitirPgdasDefis(empresaId, rascunho);
      setResultadoTx(resp);
      notificarToast('DEFIS transmitida com sucesso.');
      setAba('consulta');
      await carregar(true);
    } catch (e) {
      emitirErro(e.message || 'Erro ao transmitir DEFIS.');
    } finally {
      setTransmitindo(false);
    }
  }

  if (!empresaId) {
    return <p className="fis-empty">Selecione uma empresa.</p>;
  }

  if (loading && !ctx) {
    return <p className="apu-hint">Carregando DEFIS…</p>;
  }

  const declaracoes = ctx?.declaracoes || [];
  const qtdPendentes = rascunho ? contarPendentes(rascunho) : 0;
  const podeTransmitir = rascunho && validarRascunhoDefis(rascunho).length === 0;

  return (
    <>
    <FiscalToolbar className="sn-view-toolbar">
      <span className="sn-view-toolbar__title">DEFIS</span>
    </FiscalToolbar>
    <div className="sn-view-card sn-defis">
      <div className="sn-defis__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          className={`sn-defis__tab${aba === 'consulta' ? ' sn-defis__tab--active' : ''}`}
          onClick={() => setAba('consulta')}
        >
          Consultar
        </button>
        <button
          type="button"
          role="tab"
          className={`sn-defis__tab${aba === 'preparar' ? ' sn-defis__tab--active' : ''}`}
          onClick={() => setAba('preparar')}
        >
          Preparar / Transmitir
        </button>
        <div style={{ marginLeft: 'auto' }}>
          <SincronizarReceitaButton
            onSync={() => carregar(true)}
            loading={loading}
            disabled={!empresaId}
            ultimaSincronizacao={ultimaSync}
          />
        </div>
      </div>

      {erro && <p className="fis-error">{erro}</p>}

      {resultadoTx?.transmitido && aba === 'consulta' && (
        <div className="sn-defis__resultado">
          <p className="apu-hint apu-hint--ok">DEFIS transmitida com sucesso.</p>
          <div className="fis-actions sn-ecac-actions">
            {resultadoTx.recibo?.pdf && (
              <button
                type="button"
                className="fis-btn fis-btn--secondary"
                onClick={() => baixarPdf(resultadoTx.recibo.pdf, resultadoTx.recibo.nomeArquivo)}
              >
                Baixar recibo
              </button>
            )}
            {resultadoTx.declaracao?.pdf && (
              <button
                type="button"
                className="fis-btn fis-btn--secondary"
                onClick={() =>
                  baixarPdf(resultadoTx.declaracao.pdf, resultadoTx.declaracao.nomeArquivo)
                }
              >
                Baixar declaração
              </button>
            )}
          </div>
        </div>
      )}

      {aba === 'consulta' && (
        <>
          {ctx?.listaErro && !erro && <p className="fis-error">{ctx.listaErro}</p>}

          {declaracoes.length === 0 && !ctx?.listaErro && !erro ? (
            <p className="fis-empty">Nenhuma DEFIS transmitida.</p>
          ) : (
            <div className="sn-defis__lista">
              <div className="sn-defis__table-wrap">
                <table className="sn-defis__table">
                  <thead>
                    <tr>
                      <th>Ano</th>
                      <th>ID DEFIS</th>
                      <th>Tipo</th>
                      <th>Transmissão</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {declaracoes.map((d) => (
                      <tr key={`${d.anoCalendario || ''}-${d.numeroDeclaracao}`}>
                        <td>{d.anoCalendario || '—'}</td>
                        <td>{d.numeroDeclaracao}</td>
                        <td>{d.tipoDeclaracao || '—'}</td>
                        <td>{formatDataHoraBr(d.dataHoraTransmissao)}</td>
                        <td className="sn-defis__acoes-celula">
                          <div className="sn-defis__acoes-inline">
                            <button
                              type="button"
                              className="fis-btn fis-btn--secondary sn-defis__btn-sm"
                              disabled={!!baixando}
                              onClick={() => baixarDocDefis(d, 'recibo')}
                            >
                              {baixando === `${d.numeroDeclaracao}-recibo` ? 'Baixando…' : 'Baixar recibo'}
                            </button>
                            <button
                              type="button"
                              className="fis-btn fis-btn--secondary sn-defis__btn-sm"
                              disabled={!!baixando}
                              onClick={() => baixarDocDefis(d, 'declaracao')}
                            >
                              {baixando === `${d.numeroDeclaracao}-declaracao`
                                ? 'Baixando…'
                                : 'Baixar declaração'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {aba === 'preparar' && (
        <div className="sn-defis__preparar">
          <div className="sn-defis__toolbar">
            <label className="sn-defis__label" htmlFor="sn-defis-ano-preparar">
              Ano-calendário
            </label>
            <select
              id="sn-defis-ano-preparar"
              className="sn-ecac-input sn-defis__select"
              value={anoPreparar}
              disabled={preparando || transmitindo}
              onChange={(e) => {
                setAnoPreparar(e.target.value);
                setRascunho(null);
              }}
            >
              {anosOpcoes.map((a) => (
                <option key={a} value={String(a)}>
                  {a}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="fis-btn fis-btn--primary"
              disabled={preparando || transmitindo}
              onClick={gerarRascunho}
            >
              {preparando ? 'Calculando…' : 'Gerar rascunho'}
            </button>
          </div>

          {rascunho && (
            <>
              <PgdasDefisForm rascunho={rascunho} onChange={setRascunho} />

              <div className="fis-actions sn-ecac-actions sn-defis__acoes">
                <button
                  type="button"
                  className="fis-btn fis-btn--primary"
                  disabled={transmitindo || !podeTransmitir}
                  onClick={transmitir}
                >
                  {transmitindo
                    ? 'Transmitindo…'
                    : qtdPendentes > 0
                      ? `Transmitir DEFIS (${qtdPendentes} pendente${qtdPendentes > 1 ? 's' : ''})`
                      : 'Transmitir DEFIS'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
    </>
  );
}
