'use client';

import { useCallback, useEffect, useState } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';

function parseCompetencia(comp) {
  const m = String(comp || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return { ano: null, mes: null };
  return { ano: Number(m[1]), mes: Number(m[2]) };
}

function formatReais(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Guia da folha (DCTFWeb previdenciária) da EMPRESA — só depois do S-1299.
 * Uma guia para todos os sócios; fica no card de fechamento do painel mensal.
 */
export default function EsocialGuiaFolha({ empresaId, competencia, fechada }) {
  const [status, setStatus] = useState(null);
  const [executando, setExecutando] = useState('');
  const { ano, mes } = parseCompetencia(competencia);

  const carregar = useCallback(async () => {
    if (!empresaId || !ano || !mes) return;
    try {
      const data = await contabilService.getEsocialDctfFolhaStatus(empresaId, ano, mes, { force: true });
      setStatus(data);
    } catch (e) {
      notificarToast(e.message || 'Não foi possível consultar a DCTFWeb da folha.', 'erro');
    }
  }, [empresaId, ano, mes]);

  useEffect(() => {
    if (fechada) carregar();
  }, [fechada, carregar]);

  async function baixarPdf(tipo) {
    try {
      const { blob, filename } = await contabilService.downloadEsocialDctfFolhaPdf(empresaId, ano, mes, tipo);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `dctfweb-folha-${tipo}-${competencia}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      notificarToast(e.message || 'Erro ao baixar o PDF.', 'erro');
    }
  }

  async function gerarGuia() {
    setExecutando('guia');
    try {
      await contabilService.gerarGuiaEsocialDctfFolha(empresaId, ano, mes);
      await carregar();
      notificarToast(`Guia da folha ${competencia} gerada.`);
    } catch (e) {
      notificarToast(e.message || 'Erro ao gerar a guia.', 'erro');
    } finally {
      setExecutando('');
    }
  }

  async function sincronizar() {
    setExecutando('sync');
    try {
      await contabilService.transmitirEsocialDctfFolha(empresaId, ano, mes);
      await carregar();
      notificarToast('DCTFWeb sincronizada com o e-CAC.');
    } catch (e) {
      notificarToast(e.message || 'Erro ao sincronizar a DCTFWeb.', 'erro');
    } finally {
      setExecutando('');
    }
  }

  if (!fechada || !empresaId) return null;

  const podeSincronizar = !status?.transmitido || status?.viaS1299 || !status?.reciboDisponivel;
  const linha = [
    status?.mensagem || (status?.transmitido ? `DCTFWeb transmitida${status.numeroRecibo ? ` · recibo ${status.numeroRecibo}` : ''}` : 'DCTFWeb ainda não localizada no e-CAC'),
    status?.valorFolha > 0 ? `INSS da folha ${formatReais(status.valorFolha)}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="eso-monthly__guia">
      <div className="eso-monthly__guia-copy">
        <strong>Guia da folha (DARF)</strong>
        <small>{status ? linha : 'Consultando a DCTFWeb…'}</small>
        {status?.guiaLegadaDisponivel && (
          <small className="is-warning">Existe uma guia antiga desta competência; gere de novo para ter a guia só da folha.</small>
        )}
      </div>
      <div className="eso-monthly__decision-actions">
        {podeSincronizar && (
          <button type="button" className="fis-btn fis-btn--ghost" disabled={!!executando} onClick={sincronizar}>
            {executando === 'sync' ? 'Sincronizando…' : 'Sincronizar e-CAC'}
          </button>
        )}
        {status?.reciboDisponivel && (
          <button type="button" className="fis-btn fis-btn--ghost" disabled={!!executando} onClick={() => baixarPdf('recibo')}>
            Recibo PDF
          </button>
        )}
        {status?.guiaDisponivel ? (
          <>
            <button type="button" className="fis-btn fis-btn--ghost" disabled={!!executando} onClick={gerarGuia}>
              {executando === 'guia' ? 'Gerando…' : 'Gerar de novo'}
            </button>
            <button type="button" className="fis-btn fis-btn--primary" disabled={!!executando} onClick={() => baixarPdf('guia')}>
              Baixar guia
            </button>
          </>
        ) : (
          <button type="button" className="fis-btn fis-btn--primary" disabled={!!executando || !status} onClick={gerarGuia}>
            {executando === 'guia' ? 'Gerando…' : 'Gerar guia'}
          </button>
        )}
      </div>
    </div>
  );
}
