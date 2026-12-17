'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import './Reforma.css';

function aplicarRelatorio(rel, setHtml) {
  setHtml(rel?.html || '');
}

/**
 * Comunicado MEI (preview + Gerar PDF).
 * UX espelha ReformaPanel (toolbar Recarregar / Gerar PDF + rt-doc).
 */
export default function ReformaMeiPanel({ embedded = false, empresaIdFixo = null }) {
  const [html, setHtml] = useState('');
  const [carregando, setCarregando] = useState(() => {
    if (!empresaIdFixo) return false;
    return !contabilService.getReformaMeiDocumentoHtmlCache(empresaIdFixo);
  });
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [erro, setErro] = useState('');
  const seq = useRef(0);

  const carregar = useCallback(async ({ force = false } = {}) => {
    if (!empresaIdFixo) return;
    const n = ++seq.current;
    const cached = force
      ? null
      : contabilService.getReformaMeiDocumentoHtmlCache(empresaIdFixo);
    if (cached) {
      aplicarRelatorio(cached, setHtml);
      setCarregando(false);
    } else {
      setCarregando(true);
    }
    setErro('');
    try {
      const rel = await contabilService.getReformaMeiDocumentoHtml(empresaIdFixo, {
        force,
        onRevalidate: (fresh) => {
          if (n !== seq.current) return;
          aplicarRelatorio(fresh, setHtml);
        },
      });
      if (n !== seq.current) return;
      aplicarRelatorio(rel, setHtml);
    } catch (e) {
      if (n !== seq.current) return;
      if (!cached) {
        setHtml('');
        setErro(e?.message || 'Falha ao montar o comunicado');
      }
    } finally {
      if (n === seq.current) setCarregando(false);
    }
  }, [empresaIdFixo]);

  useEffect(() => {
    if (!empresaIdFixo) return undefined;
    carregar();
    return undefined;
  }, [carregar, empresaIdFixo]);

  const gerarPdf = useCallback(async () => {
    if (!empresaIdFixo || gerandoPdf) return;
    setGerandoPdf(true);
    setErro('');
    try {
      const { blob, filename } = await contabilService.baixarReformaMeiDocumento(empresaIdFixo);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'reforma-mei.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e?.message || 'Falha ao gerar PDF');
    } finally {
      setGerandoPdf(false);
    }
  }, [empresaIdFixo, gerandoPdf]);

  const busy = carregando || gerandoPdf;

  return (
    <div className={`rt-wrap${embedded ? ' rt-wrap--embedded' : ''}`}>
      <div className="rt-sticky">
        <div
          className="rt-toolbar"
          aria-busy={carregando}
          aria-label="Comunicado MEI — Reforma Tributária"
        >
          <div className="rt-anexo-relatorio" role="group" aria-label="Tipo de documento">
            <span className="rt-toolbar__lab">Documento</span>
            <span className="rt-anexo-vazio">Comunicado MEI · Reforma Tributária</span>
          </div>

          <div className="rt-toolbar__acoes">
            <button
              type="button"
              className="ui-btn-ghost rt-recarregar"
              onClick={() => carregar({ force: true })}
              disabled={busy}
            >
              Recarregar
            </button>
            <button
              type="button"
              className="ui-btn-primary rt-pdf"
              onClick={gerarPdf}
              disabled={!html || busy}
            >
              {gerandoPdf ? 'Gerando PDF…' : 'Gerar PDF'}
            </button>
          </div>
        </div>

        {erro ? <div className="rt-erro" role="alert">{erro}</div> : null}
      </div>

      <div className="rt-scroll ui-scroll-y" aria-busy={carregando}>
        {carregando && !html ? (
          <HubLoadingCentro text="Carregando comunicado MEI…" />
        ) : html ? (
          <article
            className="rt-doc doc-compact"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <p className="rt-hint">
            {empresaIdFixo
              ? 'Não foi possível montar o comunicado. Recarregue.'
              : 'Selecione uma empresa.'}
          </p>
        )}
      </div>
    </div>
  );
}
