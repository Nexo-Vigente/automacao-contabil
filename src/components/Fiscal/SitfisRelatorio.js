'use client';

import { useMemo } from 'react';
import { nomeArquivoSitfis } from '@/utils/nomeArquivoFiscal';
import '@/app/fiscal-modulos.css';

export default function SitfisRelatorio({ data, formatCnpj, children = null }) {
  const pdfBase64 =
    data?.relatorio?.pdfBase64 ||
    data?.relatorio?.dados?.pdf ||
    data?.relatorio?.dados?.relatorioPdf ||
    null;

  const pdfUrl = useMemo(() => {
    if (!pdfBase64) return null;
    return `data:application/pdf;base64,${pdfBase64}`;
  }, [pdfBase64]);

  const arquivo = nomeArquivoSitfis(
    data?.razaoSocial || data?.razao_social || data?.nomeFantasia || data?.nome_fantasia || data?.cnpj,
    data?.consultadoEm || data?.consultado_em,
  );

  function baixarPdf() {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = arquivo;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function abrirPdf() {
    if (!pdfUrl) return;
    window.open(pdfUrl, '_blank', 'noopener,noreferrer');
  }

  const cnpjFmt = formatCnpj
    ? formatCnpj(data?.cnpj)
    : formatarCnpj(data?.cnpj);

  if (!pdfBase64) {
    return (
      <p className="fis-subtitle" style={{ margin: 0 }}>
        Relatório PDF não disponível nesta consulta.
      </p>
    );
  }

  const consultadoEm = data?.consultadoEm || data?.consultado_em;

  return (
    <div className="fis-sitfis">
      <div className="fis-sitfis__info">
        <span className="fis-sitfis__icone" aria-hidden>PDF</span>
        <div className="fis-sitfis__textos">
          <p className="fis-sitfis__titulo">Relatório de situação fiscal (SITFIS)</p>
          <p className="fis-sitfis__meta">
            <span>CNPJ {cnpjFmt}</span>
            {consultadoEm && (
              <span>Consultado em {new Date(consultadoEm).toLocaleString('pt-BR')}</span>
            )}
          </p>
          <p className="fis-sitfis__arquivo" title={arquivo}>{arquivo}</p>
        </div>
      </div>
      <div className="fis-sitfis__actions">
        <button type="button" className="ui-btn-primary fis-sitfis__btn" onClick={abrirPdf}>
          Abrir PDF
        </button>
        <button type="button" className="ui-btn-ghost fis-sitfis__btn" onClick={baixarPdf}>
          Baixar PDF
        </button>
        {children && <span className="fis-sitfis__divisor" aria-hidden />}
        {children}
      </div>
    </div>
  );
}

function formatarCnpj(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 14) return v || '—';
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}
