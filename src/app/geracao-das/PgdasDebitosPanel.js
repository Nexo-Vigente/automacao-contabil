'use client';

import { useState, useEffect } from 'react';
import contabilService from '@/services/contabilService';
import { nomeArquivoCompetencia, TIPOS as TIPOS_ARQUIVO } from '@/utils/nomeArquivoFiscal';
import { FiscalToolbar } from '@/components/Fiscal/FiscalToolbar';

const TIPOS = [
  {
    id: 'cobranca',
    label: 'DAS em cobrança',
    servico: 'GERARDASCOBRANCA17',
    desc: 'Período em débito no sistema de cobrança da RFB (2ª via vencida com multa/juros). Débito vencido há pouco entra na cobrança só após processamento interno da RFB.',
  },
  {
    id: 'processo',
    label: 'DAS por processo',
    servico: 'GERARDASPROCESSO18',
    desc: 'Guia vinculada a processo administrativo/judicial.',
  },
];

const PORTAL_SIMPLES_DEBITOS =
  'https://www8.receita.fazenda.gov.br/SimplesNacional/Servicos/Grupo.aspx?grp=t&area=2';

const MESES = [
  { v: '01', l: 'Jan' },
  { v: '02', l: 'Fev' },
  { v: '03', l: 'Mar' },
  { v: '04', l: 'Abr' },
  { v: '05', l: 'Mai' },
  { v: '06', l: 'Jun' },
  { v: '07', l: 'Jul' },
  { v: '08', l: 'Ago' },
  { v: '09', l: 'Set' },
  { v: '10', l: 'Out' },
  { v: '11', l: 'Nov' },
  { v: '12', l: 'Dez' },
];

function formatMoeda(v) {
  if (v == null || v === '') return '—';
  const n = Number(String(v).replace(',', '.'));
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function extrairDetalheGuia(guia) {
  const das = guia?.das;
  const item = Array.isArray(das) ? das[0] : das;
  return item?.detalhamentoDas || item?.detalhamento?.[0] || item || null;
}

function extrairPdfGuia(guia) {
  const das = guia?.das;
  const item = Array.isArray(das) ? das[0] : das;
  const det = extrairDetalheGuia(guia);
  return item?.pdf || det?.pdf || das?.pdf || item?.docArrecadacaoPdfB64 || null;
}

export default function PgdasDebitosPanel({
  empresaId,
  empresaNome,
  ano,
  preset,
  onErro,
  onInfo,
  onSuccess,
}) {
  const [tipo, setTipo] = useState('cobranca');
  const [mes, setMes] = useState('01');
  const [numeroProcesso, setNumeroProcesso] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [guia, setGuia] = useState(null);
  const [bloqueioApi, setBloqueioApi] = useState(false);

  useEffect(() => {
    if (!preset?.periodoApuracao) return;
    const mesPreset = preset.mes || String(preset.periodoApuracao).slice(4, 6);
    if (mesPreset) setMes(mesPreset);
    if (preset.tipo) setTipo(preset.tipo);
    setGuia(null);
    setBloqueioApi(false);
  }, [preset]);

  const periodoApuracao = `${ano}${mes}`;
  const tipoSel = TIPOS.find((t) => t.id === tipo);
  const presetAtivo =
    preset?.periodoApuracao && preset.periodoApuracao === periodoApuracao;

  async function emitir() {
    if (!empresaId) return;
    setCarregando(true);
    onErro?.('');
    setGuia(null);
    setBloqueioApi(false);
    try {
      let res;
      if (tipo === 'cobranca') {
        res = await contabilService.gerarDasCobranca(empresaId, periodoApuracao);
      } else {
        if (!numeroProcesso.trim()) {
          onErro?.('Informe o número do processo.');
          return;
        }
        res = await contabilService.gerarDasProcesso(empresaId, numeroProcesso.trim());
      }

      const pdf = extrairPdfGuia(res);
      const det = extrairDetalheGuia(res);
      const valor = det?.valores?.totalMoeda || det?.valores?.total || null;

      if (!pdf) {
        const msgSerpro = (res.mensagens || [])
          .map((m) => m.texto || m.codigo)
          .filter(Boolean)
          .join('; ');
        const semDebito = /não foram encontrados débitos|nao foram encontrados debitos/i.test(
          msgSerpro || ''
        );
        if (semDebito) setBloqueioApi(true);
        onErro?.(
          msgSerpro ||
            'Serpro não retornou PDF da guia. O débito pode ainda não estar em cobrança — use o portal da Receita.'
        );
        return;
      }

      setGuia(res);
      const a = document.createElement('a');
      a.href = `data:application/pdf;base64,${pdf}`;
      a.download =
        res.nomeArquivoGuia ||
        nomeArquivoCompetencia(TIPOS_ARQUIVO.PGDAS_GUIA, empresaNome, periodoApuracao);
      a.click();

      const labelMes = MESES.find((m) => m.v === mes)?.l || mes;
      onSuccess?.(
        `Guia ${tipo} — ${labelMes}/${ano} baixada.` + (valor ? ` Valor: R$ ${valor}.` : '')
      );
    } catch (err) {
      const msg = err.message || 'Erro ao emitir guia de débito.';
      if (/não foram encontrados débitos|nao foram encontrados debitos|parâmetros de entrada inválidos/i.test(msg)) {
        setBloqueioApi(true);
      }
      onErro?.(msg);
    } finally {
      setCarregando(false);
    }
  }

  const det = extrairDetalheGuia(guia);
  const valores = det?.valores || {};
  const valorTotal = valores.totalMoeda || valores.total || null;
  const vencimento = det?.dataVencimento || null;
  const numeroDoc = det?.numeroDocumento || null;
  const pdfBase64 = extrairPdfGuia(guia);

  function baixarPdf() {
    if (!pdfBase64) return;
    const a = document.createElement('a');
    a.href = `data:application/pdf;base64,${pdfBase64}`;
    a.download =
      guia?.nomeArquivoGuia ||
      nomeArquivoCompetencia(TIPOS_ARQUIVO.PGDAS_GUIA, empresaNome, periodoApuracao);
    a.click();
  }

  return (
    <div className="sn-debitos">
      <FiscalToolbar className="sn-view-toolbar">
        <span className="sn-view-toolbar__title">Débitos / Cobrança</span>
      </FiscalToolbar>

      <div className="sn-view-card">
      <p className="fis-subtitle sn-intro">
        Emissão de guias alternativas do PGDAS-D — use quando o DAS já existe ou está vencido.
      </p>

      {preset?.periodoApuracao && (
        <div className="sn-debitos-preset">
          <p className="sn-debitos-preset__title">
            2ª via solicitada — {preset.competenciaLabel || preset.periodoApuracao}
          </p>
          <p className="sn-debitos-preset__text">
            {preset.numeroDas && (
              <>
                DAS original nº <strong>{preset.numeroDas}</strong>
                {preset.valorDeclarado != null ? ` · ${formatMoeda(preset.valorDeclarado)}` : ''}
                .{' '}
              </>
            )}
            Comece por <strong>DAS em cobrança</strong> (2ª via vencida). Se o Serpro não encontrar o
            débito — vencimento recente ainda não processado pela cobrança da RFB — a guia sai apenas
            pelo <strong>Portal do Simples Nacional</strong> (o atalho aparece aqui após a tentativa).
          </p>
        </div>
      )}

      <div className="sn-debitos-tabs">
        {TIPOS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`sn-debitos-tab${tipo === t.id ? ' sn-debitos-tab--ativo' : ''}${
              presetAtivo && preset.tipo === t.id ? ' sn-debitos-tab--sugerido' : ''
            }`}
            onClick={() => {
              setTipo(t.id);
              setGuia(null);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tipoSel && (
        <p className="fis-subtitle sn-wizard__hint">
          <code>{tipoSel.servico}</code> — {tipoSel.desc}
        </p>
      )}

      <div className="sn-wizard__grid" style={{ marginTop: 12 }}>
        {tipo === 'cobranca' && (
          <label className="sn-field">
            <span className="sn-field__label">Período (PA)</span>
            <select
              className="sn-field__input"
              value={mes}
              onChange={(e) => setMes(e.target.value)}
            >
              {MESES.map((m) => (
                <option key={m.v} value={m.v}>
                  {m.l}/{ano}
                </option>
              ))}
            </select>
          </label>
        )}
        {tipo === 'processo' && (
          <label className="sn-field sn-field--wide">
            <span className="sn-field__label">Número do processo</span>
            <input
              className="sn-field__input"
              type="text"
              value={numeroProcesso}
              onChange={(e) => setNumeroProcesso(e.target.value)}
              placeholder="Ex.: 12345678901234567890"
            />
          </label>
        )}
      </div>

      {bloqueioApi && (
        <div className="sn-debitos-portal">
          <p className="sn-debitos-portal__title">A API Serpro não liberou a 2ª via deste PA</p>
          <p className="sn-debitos-portal__text">
            O Serpro recusou a emissão pela API (ex.: MSG_ISN_070). Pode ser débito vencido ainda
            fora do módulo de cobrança — ou PA já quitado com guia órfã no índice. Antes de pagar,
            confira o extrato de <strong>todas</strong> as guias do PA no painel (CONSEXTRATO16).
            Quando o débito entrar em cobrança, a aba «DAS em cobrança» volta a funcionar.
          </p>
          <p className="sn-debitos-portal__text">
            <strong>Se o débito for real:</strong> abra o Portal do Simples Nacional com o certificado da
            empresa → menu <strong>Débitos</strong> → Consultar/Gerar DAS → PA{' '}
            {MESES.find((m) => m.v === mes)?.l || mes}/{ano} → informe a data de pagamento (hoje) →
            gere o PDF com código de barras (principal + multa + juros).
          </p>
          <div className="fis-actions" style={{ marginTop: 10 }}>
            <a
              className="fis-btn"
              href={PORTAL_SIMPLES_DEBITOS}
              target="_blank"
              rel="noopener noreferrer"
            >
              Abrir Portal Simples Nacional
            </a>
          </div>
        </div>
      )}

      <div className="fis-actions" style={{ marginTop: 12 }}>
        <button className="fis-btn" type="button" onClick={emitir} disabled={carregando}>
          {carregando ? 'Emitindo…' : 'Emitir guia DAS'}
        </button>
      </div>

      {guia && (
        <div className="sn-view-result" style={{ marginTop: 16 }}>
          <h3 className="fis-sectiontitle">
            Guia emitida
            {guia.mock && <span className="fis-tag fis-tag--demo">mock</span>}
          </h3>
          <div className="fis-grid">
            {valorTotal && (
              <div className="fis-stat">
                <p className="fis-stat__label">Valor</p>
                <p className="fis-stat__value">R$ {valorTotal}</p>
              </div>
            )}
            {vencimento && (
              <div className="fis-stat">
                <p className="fis-stat__label">Vencimento</p>
                <p className="fis-stat__value">{vencimento}</p>
              </div>
            )}
          </div>
          {numeroDoc && (
            <p className="fis-subtitle" style={{ marginTop: 8 }}>
              Nº documento: {numeroDoc}
            </p>
          )}
          {pdfBase64 && (
            <div className="fis-actions" style={{ marginTop: 12 }}>
              <button className="fis-btn" type="button" onClick={baixarPdf}>
                Baixar guia (PDF) novamente
              </button>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
