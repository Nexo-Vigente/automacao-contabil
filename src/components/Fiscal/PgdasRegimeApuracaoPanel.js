'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import SincronizarReceitaButton from '@/components/Fiscal/SincronizarReceitaButton';
import { FiscalToolbar } from '@/components/Fiscal/FiscalToolbar';

function formatDataHoraBr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 19).replace('T', ' ');
  return d.toLocaleString('pt-BR');
}

function baixarPdfDemonstrativo(pdfBase64, nomeArquivo) {
  if (!pdfBase64) return;
  const a = document.createElement('a');
  a.href = `data:application/pdf;base64,${pdfBase64}`;
  a.download = nomeArquivo || 'demonstrativo-regime-apuracao.pdf';
  a.click();
}

/**
 * Regime de apuração de receitas (competência vs caixa) — somente consulta Serpro.
 * Não envia EFETUAROPCAOREGIME101; alteração apenas no e-CAC.
 */
export default function PgdasRegimeApuracaoPanel({ empresaId, onErro = null }) {
  const [ctx, setCtx] = useState(null);
  const [anoSel, setAnoSel] = useState('');
  const [loading, setLoading] = useState(false);
  const [consultando, setConsultando] = useState(false);
  const [erro, setErro] = useState('');
  const [ultimaSync, setUltimaSync] = useState(null);

  const emitirErro = useCallback(
    (msg) => {
      setErro(msg || '');
      if (msg) onErro?.(msg);
    },
    [onErro]
  );

  const carregar = useCallback(
    async (ano, sync = false) => {
      if (!empresaId) {
        setCtx(null);
        return;
      }
      setLoading(true);
      emitirErro('');
      try {
        const data = await contabilService.getPgdasRegimeApuracao(empresaId, ano || undefined, { sync });
        setCtx(data);
        setAnoSel(String(data?.anoSelecionado || ano || new Date().getFullYear()));
        if (sync) {
          const agora = new Date().toISOString();
          setUltimaSync(agora);
          try {
            localStorage.setItem(`regime-sync-${empresaId}`, agora);
          } catch {
            /* ignore */
          }
        }
      } catch (e) {
        setCtx(null);
        emitirErro(e.message || 'Erro ao consultar regime de apuração.');
      } finally {
        setLoading(false);
      }
    },
    [empresaId, emitirErro]
  );

  useEffect(() => {
    carregar();
  }, [carregar]);

  useEffect(() => {
    if (!empresaId) {
      setUltimaSync(null);
      return;
    }
    try {
      setUltimaSync(localStorage.getItem(`regime-sync-${empresaId}`) || null);
    } catch {
      setUltimaSync(null);
    }
  }, [empresaId]);

  async function trocarAno(ano) {
    setAnoSel(ano);
    setConsultando(true);
    emitirErro('');
    try {
      const data = await contabilService.getPgdasRegimeApuracao(empresaId, ano);
      setCtx(data);
    } catch (e) {
      emitirErro(e.message || 'Erro ao consultar ano.');
    } finally {
      setConsultando(false);
    }
  }

  if (!empresaId) {
    return <p className="fis-empty">Selecione uma empresa.</p>;
  }

  if (loading && !ctx) {
    return <p className="apu-hint">Consultando regime de apuração no Serpro…</p>;
  }

  const opcao = ctx?.opcao;
  const anos = ctx?.anos || [];
  const regimeLabel = opcao?.regimeApuracao || '—';

  return (
    <>
    <FiscalToolbar className="sn-view-toolbar">
      <span className="sn-view-toolbar__title">Regime de apuração</span>
    </FiscalToolbar>
    <div className="sn-view-card sn-regime-apuracao">
      <p className="fis-subtitle sn-intro">
        Consulta a opção vigente pelo regime de <strong>competência</strong> ou{' '}
        <strong>caixa</strong> para o ano-calendário selecionado (Serpro REGIMEAPURACAO ·
        CONSULTAROPCAOREGIME103).
      </p>

      <p className="apu-hint apu-hint--warn sn-regime-apuracao__aviso">
        {ctx?.avisoAlteracao ||
          'Alteração de regime só no e-CAC. Este painel não envia opção ao Serpro.'}
      </p>

      {ctx?.mock && (
        <p className="apu-hint">Modo demonstração (SERPRO_MOCK) — dados simulados.</p>
      )}

      <div className="sn-regime-apuracao__toolbar">
        <label className="sn-regime-apuracao__label" htmlFor="sn-regime-ano">
          Ano-calendário
        </label>
        <select
          id="sn-regime-ano"
          className="sn-ecac-input sn-regime-apuracao__select"
          value={anoSel}
          disabled={consultando || loading}
          onChange={(e) => trocarAno(e.target.value)}
        >
          {(anos.length
            ? anos.map((a) => a.anoCalendario)
            : [new Date().getFullYear(), new Date().getFullYear() - 1]
          ).map((a) => (
            <option key={a} value={String(a)}>
              {a}
            </option>
          ))}
        </select>
        {consultando && <span className="apu-hint">Atualizando…</span>}
        <div style={{ marginLeft: 'auto' }}>
          <SincronizarReceitaButton
            onSync={() => carregar(anoSel, true)}
            loading={loading || consultando}
            disabled={!empresaId}
            ultimaSincronizacao={ultimaSync}
          />
        </div>
      </div>

      {erro && <p className="fis-error">{erro}</p>}
      {ctx?.opcaoErro && !erro && (
        <p className="fis-error">{ctx.opcaoErro}</p>
      )}

      <div className="sn-regime-apuracao__resultado">
        <div className="sn-regime-apuracao__badge" data-regime={opcao?.regimeCodigo || 'COMPETENCIA'}>
          <span className="sn-regime-apuracao__badge-label">Regime vigente</span>
          <strong className="sn-regime-apuracao__badge-valor">{regimeLabel}</strong>
        </div>

        <dl className="sn-regime-apuracao__meta">
          <div>
            <dt>Opção registrada em</dt>
            <dd>{formatDataHoraBr(opcao?.dataHoraOpcao)}</dd>
          </div>
          <div>
            <dt>Ano-calendário</dt>
            <dd>{opcao?.anoCalendario || anoSel || '—'}</dd>
          </div>
          <div>
            <dt>Procuração e-CAC</dt>
            <dd>{ctx?.procuracao || '00060'}</dd>
          </div>
        </dl>
      </div>

      {opcao?.demonstrativoPdf?.pdf && (
        <div className="fis-actions sn-ecac-actions sn-regime-apuracao__acoes">
          <button
            type="button"
            className="fis-btn fis-btn--secondary"
            onClick={() =>
              baixarPdfDemonstrativo(
                opcao.demonstrativoPdf.pdf,
                opcao.demonstrativoPdf.nomeArquivo
              )
            }
          >
            Baixar demonstrativo PDF
          </button>
        </div>
      )}

      {anos.length > 0 && (
        <div className="sn-regime-apuracao__historico">
          <h3 className="fis-sectiontitle sn-regime-apuracao__hist-title">Anos disponíveis</h3>
          <table className="sn-regime-apuracao__table">
            <thead>
              <tr>
                <th>Ano</th>
                <th>Regime apurado</th>
              </tr>
            </thead>
            <tbody>
              {anos.map((a) => (
                <tr key={a.anoCalendario}>
                  <td>{a.anoCalendario}</td>
                  <td>{a.regimeApurado || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
    </>
  );
}
