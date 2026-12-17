'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { lerCompetenciaLembrada, gravarCompetenciaLembrada } from '@/lib/competenciaLembrada';
import { nomeArquivoCompetencia, TIPOS } from '@/utils/nomeArquivoFiscal';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import CarteiraRail, {
  MESES_CURTOS,
  MESES_NOMES,
  competenciaReferencia,
  labelCompetencia,
  proximaPendente,
  tiposPendentes,
  vencimentoDas,
} from '@/components/Fiscal/CarteiraRail';
import {
  FiscalToolbar,
  FiscalToolbarActions,
  FiscalToolbarField,
  FiscalToolbarSelect,
} from '@/components/Fiscal/FiscalToolbar';
import { formatCnpj } from '@/hooks/useFiscalPage';
import '@/app/fiscal-modulos.css';
import '@/app/apuracao/apuracao.css';
import '@/app/geracao-das/geracao-das.css';
import './SimplesNacionalHub.css';
import PgdasDeclararPanel from '@/app/geracao-das/PgdasDeclararPanel';
import PgdasDebitosPanel from '@/app/geracao-das/PgdasDebitosPanel';
import PgdasAuditoriaCard from '@/components/Fiscal/PgdasAuditoriaCard';
import PgdasReceitasOpcaoPanel from '@/components/Fiscal/PgdasReceitasOpcaoPanel';
import PgdasFolhaHistoricoPanel from '@/components/Fiscal/PgdasFolhaHistoricoPanel';
import PgdasRegimeApuracaoPanel from '@/components/Fiscal/PgdasRegimeApuracaoPanel';
import PgdasDefisPanel from '@/components/Fiscal/PgdasDefisPanel';
import SerproFeedback, { criarFeedbackSerpro } from '@/components/Fiscal/SerproFeedback';
import SincronizarReceitaButton from '@/components/Fiscal/SincronizarReceitaButton';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { buildAnosCalendario } from '@/utils/fiscalAnos';
import { useRegisterHubFiscalChrome } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripPillSelect, HubStripSep } from '@/components/EmpresaHub/HubStripControls';
import useTenantModulos from '@/hooks/useTenantModulos';
import { tenantTemModulo } from '@/lib/entitlements';

const ANOS = buildAnosCalendario();

const MESES = MESES_NOMES.map((l, i) => ({ v: i + 1, l }));

const MENU = [
  { id: 'consultar', label: 'Consultar Declarações', fase: 1 },
  { id: 'declarar', label: 'Declarar / Retificar', fase: 1 },
  { id: 'gerar-das', label: 'Gerar DAS', fase: 1 },
  { id: 'debitos', label: 'Débitos', fase: 1 },
  { id: 'auditoria', label: 'Auditoria', fase: 1 },
  { id: 'defis', label: 'DEFIS', fase: 1 },
  { id: 'regime', label: 'Regime de Apuração', fase: 1 },
  { id: 'receitas-opcao', label: 'Receitas Anteriores à Opção', fase: 1 },
  { id: 'folha', label: 'Folha / Pró-labore', fase: 1 },
];

/** Abas fora do menu até a integração/UI estabilizar. */
const MENU_OCULTO = new Set(['gerar-das', 'debitos', 'defis', 'regime', 'receitas-opcao']);

const SN_MENU_ICONS = {
  layers: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" />
    </svg>
  ),
  recibo: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <path d="M9 15l2 2 4-4" />
    </svg>
  ),
  declaracao: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </svg>
  ),
  guia: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="7" y1="9" x2="17" y2="9" />
      <line x1="7" y1="13" x2="13" y2="13" />
      <line x1="7" y1="17" x2="11" y2="17" />
    </svg>
  ),
};

function formatMoeda(v) {
  if (v == null || v === '') return '—';
  const n = Number(String(v).replace(',', '.'));
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDataHora(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR');
}

function isSimplesOuMei(regime) {
  const r = String(regime || '').toLowerCase();
  return r.includes('simples') && r !== 'mei' && !r.includes('microempreendedor');
}

function baixarPdfBase64(base64, nomeArquivo) {
  if (!base64) return;
  const a = document.createElement('a');
  a.href = `data:application/pdf;base64,${base64}`;
  a.download = nomeArquivo || 'documento-pgdas.pdf';
  a.click();
}

function baixarBlobArquivo(blob, nomeArquivo) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo || 'documento.pdf';
  a.click();
  URL.revokeObjectURL(url);
}

function badgeDas(c) {
  if (c.status === 'pago' || c.pago || c.dasPago === true || c.pagamento?.dataArrecadacao) {
    return { tipo: 'pago', cls: 'fis-tag fis-tag--ok', texto: 'Pago: Sim' };
  }
  if (c.status === 'vencido') {
    return {
      tipo: 'vencido',
      cls: 'fis-tag fis-tag--danger fis-tag--acao',
      texto: 'Vencido · 2ª via: portal',
    };
  }
  if (c.status === 'conferir') {
    return { tipo: 'conferir', cls: 'fis-tag fis-tag--warn', texto: 'Conferir pagamento' };
  }
  if (c.numeroDas) {
    return { tipo: 'aberto', cls: 'fis-tag fis-tag--warn', texto: 'Em aberto (no prazo)' };
  }
  return { tipo: 'sem-das', cls: 'fis-tag fis-tag--info', texto: 'Sem DAS' };
}

function formatDataBr(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-');
  return d && m && y ? `${d}/${m}/${y}` : String(iso);
}

/**
 * Painel PGDAS-D / Simples Nacional.
 * @param {object} props
 * @param {boolean} [props.embedded] — modo Hub (sem carteira lateral, empresa fixa)
 * @param {string|number} [props.empresaIdFixo] — empresa já selecionada no Hub
 * @param {object} [props.cartao] — cartão do quadro (fallback de dados da empresa)
 */
export default function SimplesNacionalPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
  onIrConfiguracao = null,
}) {
  const { token, loading: authLoading } = useAuth();
  const { modulos: tenantModulos } = useTenantModulos();
  const temAuditoria = tenantTemModulo(tenantModulos, 'auditoria');
  const searchParams = useSearchParams();
  const [empresas, setEmpresas] = useState([]);
  const [empresaId, setEmpresaId] = useState(embedded && empresaIdFixo ? String(empresaIdFixo) : '');
  const refInicial = competenciaReferencia();
  const [ano, setAno] = useState(String(refInicial.ano));
  const [mes, setMes] = useState(String(refInicial.mes));
  const [view, setView] = useState('consultar');
  const [carregandoPainel, setCarregandoPainel] = useState(false);
  const [carregandoDocs, setCarregandoDocs] = useState('');
  const [periodoEmitindo, setPeriodoEmitindo] = useState('');
  const [feedbacks, setFeedbacks] = useState([]);
  const [painel, setPainel] = useState(null);
  const [guia, setGuia] = useState(null);
  const [debitosPreset, setDebitosPreset] = useState(null);
  const [railLinhas, setRailLinhas] = useState([]);
  const [railRef, setRailRef] = useState(null);
  const [railRefresh, setRailRefresh] = useState(0);
  const [auditoriaRefresh, setAuditoriaRefresh] = useState(0);
  const [atualizacaoAberta, setAtualizacaoAberta] = useState(false);
  const [audToolbarHost, setAudToolbarHost] = useState(null);
  const hubEmpresaInitRef = useRef(null);

  useEffect(() => {
    if (view !== 'auditoria') setAudToolbarHost(null);
  }, [view]);

  function pushFeedback(item) {
    setFeedbacks((prev) => [...prev, item]);
  }

  function dismissFeedback(id) {
    setFeedbacks((prev) => prev.filter((f) => f.id !== id));
  }

  function notificarSerpro(mensagem, opts = {}) {
    pushFeedback(criarFeedbackSerpro(mensagem, opts));
  }

  useEffect(() => {
    if (authLoading || !token) return;
    contabilService
      .getEmpresas()
      .then((list) => setEmpresas(Array.isArray(list) ? list : []))
      .catch(() => setEmpresas([]));
  }, [token, authLoading]);

  useEffect(() => {
    if (embedded && empresaIdFixo) {
      setEmpresaId(String(empresaIdFixo));
      return;
    }
    const v = searchParams.get('view');
    if (v === 'carteira') setView('consultar');
    else if (v && MENU.some((m) => m.id === v) && !MENU_OCULTO.has(v)) setView(v);
    const emp = searchParams.get('empresa');
    if (emp) setEmpresaId(emp);
    const a = searchParams.get('ano');
    if (a) setAno(a);
    const m = searchParams.get('mes');
    if (m) setMes(m);
  }, [searchParams, embedded, empresaIdFixo]);

  const handleRailData = useCallback((payload) => {
    setRailLinhas(payload.linhas || []);
    setRailRef(payload.ref || null);
  }, []);

  const recarregarRailCarteira = useCallback(({ force = false } = {}) => {
    if (!embedded || !empresaId || authLoading || !token) return;
    const ref = competenciaReferencia();
    const opts = { regime: 'sn', refMes: ref.mes, refAno: ref.ano };
    const cached = contabilService.getCarteiraAnoCache(ref.ano, opts);
    if (cached?.linhas?.length) {
      handleRailData({ linhas: cached.linhas, ref, resumo: cached.resumo || null });
    }
    let ativo = true;
    const aplicar = (data) => {
      if (!ativo || !data) return;
      handleRailData({
        linhas: data.linhas || [],
        ref: data.ref || ref,
        resumo: data.resumo || null,
      });
    };
    contabilService
      .getCarteiraAno(ref.ano, {
        ...opts,
        force,
        onRevalidate: aplicar,
      })
      .then(aplicar)
      .catch(() => {
        if (ativo && !cached?.linhas?.length) handleRailData({ linhas: [], ref, resumo: null });
      });
    return () => { ativo = false; };
  }, [embedded, empresaId, authLoading, token, handleRailData]);

  const handleCarteiraRefreshAuditoria = useCallback(() => {
    recarregarRailCarteira({ force: true });
  }, [recarregarRailCarteira]);

  /** Hub: status mês a mês — bolinhas alinhadas à auditoria SN */
  useEffect(() => {
    if (!embedded || !empresaId || authLoading || !token) return;
    return recarregarRailCarteira({ force: true });
  }, [embedded, empresaId, authLoading, token, railRefresh, recarregarRailCarteira]);

  useEffect(() => {
    if (!embedded || !empresaId || !railRef?.ano || !railRef?.mes) return;
    if (hubEmpresaInitRef.current === String(empresaId)) return;
    hubEmpresaInitRef.current = String(empresaId);
    const lembrada = lerCompetenciaLembrada('simples', empresaId);
    setAno(lembrada?.ano || String(railRef.ano));
    setMes(lembrada?.mes || String(railRef.mes));
  }, [embedded, empresaId, railRef?.ano, railRef?.mes]);

  useEffect(() => {
    // Só grava depois que a competência inicial desta empresa já foi definida.
    if (!embedded || !empresaId || hubEmpresaInitRef.current !== String(empresaId)) return;
    gravarCompetenciaLembrada('simples', empresaId, ano, mes);
  }, [embedded, empresaId, ano, mes]);

  useEffect(() => {
    if (embedded) return;
    if (!railRef?.ano || !railRef?.mes) return;
    if (searchParams.get('ano') || searchParams.get('mes')) return;
    setAno(String(railRef.ano));
    setMes(String(railRef.mes));
  }, [embedded, railRef?.ano, railRef?.mes, searchParams]);

  function selecionarEmpresa(row) {
    if (!row?.empresaId) return;
    setEmpresaId(String(row.empresaId));
    setGuia(null);
    setDebitosPreset(null);
  }

  const carregarPainel = useCallback(async (opts = {}) => {
    const silencioso = opts.silencioso === true;
    const force = opts.force === true;
    const override = opts.override === true;
    if (!empresaId || !ano) return;
    const cached = contabilService.getDasPainelCache(empresaId, ano);
    if (cached) setPainel(cached);
    if (!cached && !silencioso) setCarregandoPainel(true);
    if (!silencioso) setGuia(null);
    try {
      const res = opts.somenteBanco
        ? await contabilService.atualizarDasPainelDoBanco(empresaId, ano)
        : await contabilService.getDasPainel(empresaId, ano, {
            force,
            override,
            onRevalidate: (fresh) => setPainel(fresh),
          });
      setPainel(res);
      if (opts.notificarBanco) {
        notificarSerpro('Dados transmitidos pela plataforma e último cache do Serpro foram relidos.', {
          tipo: 'success',
          titulo: 'Atualizado pelo banco',
          autoCloseMs: 6000,
        });
      } else if (res?.semProcuracao && !silencioso) {
        notificarSerpro(
          'Este CNPJ não tem procuração e-CAC ativa no Serpro — a última consulta falhou (403). ' +
            'Registre a procuração no e-CAC e clique em "Sincronizar" de novo. ' +
            'Nenhuma chamada paga foi feita agora.',
          { tipo: 'error', titulo: 'Sem procuração e-CAC', autoCloseMs: 12000 }
        );
      } else if (opts.notificar && res?.consultadoEm) {
        const consultadas = res.extratoConsultados ?? 0;
        const doBanco = res.extratoViaCache ?? Math.max(0, (res.totalDeclaradas || 0) - consultadas);
        notificarSerpro(
          `Sincronizado ${ano} — ${consultadas} competência(s) consultada(s) no Serpro; ${doBanco} já no banco.`,
          { tipo: 'info', titulo: 'Serpro', autoCloseMs: 6000 }
        );
      }
    } catch (err) {
      if ((!cached || opts.notificar || opts.notificarBanco) && !err.notificadoGlobalmente) {
        notificarSerpro(err.message || 'Erro ao carregar painel PGDAS-D.', {
          tipo: 'error',
          titulo: 'Serpro',
        });
      }
    } finally {
      setCarregandoPainel(false);
    }
  }, [empresaId, ano]);

  useEffect(() => {
    // Painel DAS (consultar/gerar) exige módulo `simples` — não carregar na view auditoria.
    if (!empresaId || authLoading || !token) return;
    if (view === 'consultar' || view === 'gerar-das') carregarPainel();
  }, [empresaId, ano, authLoading, token, carregarPainel, view]);

  useEffect(() => {
    if (view !== 'debitos') setDebitosPreset(null);
  }, [view]);

  function abrirDebitosSegundaVia(competencia) {
    if (!competencia?.periodoApuracao) return;
    notificarSerpro('Débitos / 2ª via temporariamente indisponível nesta versão.', {
      tipo: 'warn',
      titulo: 'Simples Nacional',
      autoCloseMs: 8000,
    });
  }

  function acaoGuiaDas(competencia) {
    const badge = badgeDas(competencia);
    if (badge.tipo === 'vencido') {
      abrirDebitosSegundaVia(competencia);
      return;
    }
    if (badge.tipo === 'sem-das') {
      emitirGuia(competencia.periodoApuracao, competencia);
      return;
    }
    baixarGuiaDas(competencia.periodoApuracao, competencia);
  }

  async function baixarGuiaDas(periodoApuracao, competencia) {
    if (!empresaId || !periodoApuracao) return;
    if (periodoEmitindo === periodoApuracao) return;
    setPeriodoEmitindo(periodoApuracao);
    try {
      const { blob, filename } = await contabilService.downloadPgdasGuia(empresaId, periodoApuracao);
      baixarBlobArquivo(
        blob,
        filename || nomeArquivoCompetencia(TIPOS.PGDAS_GUIA, empresaSel, periodoApuracao)
      );
      notificarSerpro(
        `Guia DAS (1ª via) de ${competencia?.competenciaLabel || periodoApuracao} baixada.`,
        { tipo: 'success', titulo: 'Guia DAS', autoCloseMs: 8000 }
      );
    } catch (err) {
      const msg = err.message || 'Erro ao baixar guia DAS.';
      if (/não possui tributo|nao possui tributo/i.test(msg)) {
        notificarSerpro(msg, { tipo: 'info', titulo: 'Guia DAS' });
        return;
      }
      if (/não foi extraído|nao foi extraido|guia-das-resposta/i.test(msg)) {
        notificarSerpro(msg, {
          tipo: 'warning',
          titulo: 'Guia DAS — reprocessar',
          detalhe: 'A resposta do Serpro foi salva. Tente novamente ou use o Portal se persistir.',
          autoCloseMs: 16000,
        });
        return;
      }
      notificarSerpro(msg, { tipo: 'error', titulo: 'Guia DAS' });
    } finally {
      setPeriodoEmitindo('');
    }
  }

  function extrairPdfGuia(res) {
    const das = res?.das;
    const item = Array.isArray(das) ? das[0] : das;
    const det =
      item?.detalhamentoDas ||
      item?.detalhamento?.[0] ||
      (Array.isArray(das) ? das[0] : das) ||
      null;
    return item?.pdf || det?.pdf || das?.pdf || item?.docArrecadacaoPdfB64 || null;
  }

  async function emitirGuia(periodoApuracao, competencia) {
    if (!empresaId || !periodoApuracao) return;
    if (periodoEmitindo === periodoApuracao) return;
    setPeriodoEmitindo(periodoApuracao);
    try {
      const res = await contabilService.gerarDas(empresaId, periodoApuracao);
      setGuia(res);

      const pdf = extrairPdfGuia(res);
      const det =
        res?.das?.detalhamento?.[0] ||
        (Array.isArray(res?.das) ? res.das[0] : res?.das) ||
        null;
      const valor = det?.valores?.totalMoeda || det?.valores?.total || null;

      if (pdf) {
        baixarPdfBase64(
          pdf,
          res.nomeArquivoGuia ||
            nomeArquivoCompetencia(TIPOS.PGDAS_GUIA, empresaSel, periodoApuracao)
        );
        notificarSerpro(
          `Guia DAS de ${competencia?.competenciaLabel || periodoApuracao} baixada.` +
            (valor ? ` Valor: R$ ${valor}.` : ''),
          { tipo: 'success', titulo: 'DAS emitido' }
        );
      } else {
        notificarSerpro('Serpro aceitou a emissão, mas o PDF da guia não veio na resposta.', {
          tipo: 'warning',
          titulo: 'DAS',
        });
      }

      await carregarPainel({ silencioso: true });
      setRailRefresh((k) => k + 1);
    } catch (err) {
      const msg = err.message || 'Erro ao emitir a guia DAS.';
      if (/DAS já emitido|já existe para este PA/i.test(msg)) {
        notificarSerpro(
          'Este PA já tem DAS emitido no Serpro. Não gere outro — use «Baixar guia DAS» ou o Portal do Simples.',
          { tipo: 'warning', titulo: 'DAS já existe', autoCloseMs: 14000 }
        );
        return;
      }
      notificarSerpro(msg, {
        tipo: 'error',
        titulo: 'Não foi possível emitir o DAS',
        detalhe: 'Transmita a declaração do PA antes de gerar o DAS.',
      });
    } finally {
      setPeriodoEmitindo('');
    }
  }

  async function baixarDocumentos(periodoApuracao, tipo) {
    if (!empresaId || !periodoApuracao) return;
    setCarregandoDocs(`${periodoApuracao}:${tipo}`);
    try {
      const res = await contabilService.getPgdasDeclaracaoRecibo(empresaId, periodoApuracao);
      if (tipo === 'recibo' && res.recibo?.pdf) {
        baixarPdfBase64(res.recibo.pdf, res.recibo.nomeArquivo || `recibo-${periodoApuracao}.pdf`);
      } else if (tipo === 'declaracao' && res.declaracao?.pdf) {
        baixarPdfBase64(
          res.declaracao.pdf,
          res.declaracao.nomeArquivo || `declaracao-${periodoApuracao}.pdf`
        );
      } else {
        notificarSerpro('PDF não retornado pelo Serpro para este período.', {
          tipo: 'warning',
          titulo: 'Download PGDAS',
        });
      }
    } catch (err) {
      notificarSerpro(err.message || 'Erro ao baixar documentos PGDAS.', {
        tipo: 'error',
        titulo: 'Serpro',
      });
    } finally {
      setCarregandoDocs('');
    }
  }

  async function baixarExtrato(numeroDas, periodoApuracao) {
    if (!empresaId || !numeroDas) return;
    setCarregandoDocs(`${periodoApuracao}:extrato`);
    try {
      const res = await contabilService.getDasExtrato(empresaId, numeroDas, periodoApuracao);
      const pdf =
        res.dados?.extrato?.pdf ||
        res.dados?.pdf ||
        res.dados?.extratoPdf ||
        res.extrato?.pdf;
      if (pdf) {
        baixarPdfBase64(
          pdf,
          res.nomeArquivoExtrato ||
            res.dados?.extrato?.nomeArquivo ||
            nomeArquivoCompetencia(TIPOS.PGDAS_EXTRATO, empresaSel, periodoApuracao)
        );
      } else {
        notificarSerpro('Extrato PDF não retornado — verifique se o DAS foi gerado.', {
          tipo: 'warning',
          titulo: 'Extrato DAS',
        });
      }
    } catch (err) {
      notificarSerpro(err.message || 'Erro ao baixar extrato do DAS.', {
        tipo: 'error',
        titulo: 'Serpro',
      });
    } finally {
      setCarregandoDocs('');
    }
  }

  const det =
    guia?.das?.detalhamento?.[0] ||
    (Array.isArray(guia?.das) ? guia.das[0] : guia?.das) ||
    null;
  const valores = det?.valores || {};
  const valorTotal = valores.totalMoeda || valores.total || valores.valorTotalDas || null;
  const vencimento = det?.dataVencimento || det?.vencimento || null;
  const numeroDoc = det?.numeroDocumento || det?.numero || null;
  const pdfBase64 = guia?.das?.pdf || det?.pdf || guia?.das?.docArrecadacaoPdfB64 || null;
  const pdfUrl = pdfBase64 ? `data:application/pdf;base64,${pdfBase64}` : null;

  if (!embedded && !authLoading && !token) {
    return <LoginPrompt />;
  }

  function baixarPdfGuia() {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download =
      guia?.nomeArquivoGuia ||
      nomeArquivoCompetencia(TIPOS.PGDAS_GUIA, empresaSel, guia?.periodoApuracao || '000000');
    a.click();
  }

  const competencias = painel?.competencias || [];
  const empresaSel =
    empresas.find((e) => String(e.id) === String(empresaId)) ||
    (cartao && String(cartao.empresa_id) === String(empresaId)
      ? {
          id: cartao.empresa_id,
          nome_fantasia: cartao.nome_fantasia,
          razao_social: cartao.razao_social,
          cnpj: cartao.cnpj,
          municipio: cartao.municipio,
          uf: cartao.uf,
          regime_tributario: cartao.regime_tributario,
        }
      : null);
  const empresaForaSn = empresaSel && !isSimplesOuMei(empresaSel.regime_tributario);

  const selRow = railLinhas.find((r) => String(r.empresaId) === String(empresaId));
  const proxima = proximaPendente(railLinhas, empresaId);
  const refLabel = labelCompetencia(railRef);
  const pendAtual = !!(railRef && selRow?.mesesStatus?.[railRef.mes - 1] === 'atual');
  const atrasados = railRef && selRow
    ? selRow.mesesStatus
        .map((st, idx) => (st === 'atraso' ? `${MESES_CURTOS[idx]}/${railRef.ano}` : null))
        .filter(Boolean)
    : [];
  const faltam = tiposPendentes(selRow);

  const nomeSel =
    selRow?.nomeFantasia ||
    selRow?.razaoSocial ||
    empresaSel?.nome_fantasia ||
    empresaSel?.razao_social ||
    'Empresa';
  const cnpjSel = selRow?.cnpj || empresaSel?.cnpj || '';
  const municipioSel = selRow?.municipio
    ? `${selRow.municipio}${selRow.uf ? `/${selRow.uf}` : ''}`
    : empresaSel?.municipio || '';

  const menuHub = MENU.filter((item) => item.id !== 'auditoria' && !MENU_OCULTO.has(item.id));
  const menuCompleto = useMemo(
    () => MENU.filter(
      (item) => !MENU_OCULTO.has(item.id) && (item.id !== 'auditoria' || temAuditoria),
    ),
    [temAuditoria],
  );

  useEffect(() => {
    if (MENU_OCULTO.has(view)) {
      setView('consultar');
      return;
    }
    if (view === 'auditoria' && !temAuditoria) {
      setView('consultar');
    }
  }, [view, temAuditoria]);

  const handleSincronizarConsultar = useCallback(() => {
    setAtualizacaoAberta(true);
  }, []);

  const atualizarConsultarPeloBanco = useCallback(() => {
    setAtualizacaoAberta(false);
    carregarPainel({ somenteBanco: true, notificarBanco: true });
  }, [carregarPainel]);

  const atualizarConsultarPeloSerpro = useCallback(() => {
    setAtualizacaoAberta(false);
    carregarPainel({
      notificar: true,
      force: true,
      override: painel?.semProcuracao === true,
    });
  }, [painel?.semProcuracao, carregarPainel]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId) return null;

    if (view === 'auditoria') {
      return (
        <>
          <HubStripPillSelect label="Ano" id="sn-aud-hub-ano" value={ano} onChange={(e) => setAno(e.target.value)}>
            {ANOS.map((a) => (
              <option key={a} value={String(a)}>
                {a}
              </option>
            ))}
          </HubStripPillSelect>
          <HubStripPillSelect label="Mês" id="sn-aud-hub-mes" value={mes} onChange={(e) => setMes(e.target.value)}>
            {MESES.map((m) => (
              <option key={m.v} value={String(m.v)}>
                {m.l}
              </option>
            ))}
          </HubStripPillSelect>
          <HubStripSep />
          <div
            ref={setAudToolbarHost}
            className="eh-l3-trailing__aud-slot sn-hub-statusbar__aud-slot"
            aria-label="Ações da auditoria"
          />
        </>
      );
    }

    if (view === 'folha' || view === 'receitas-opcao') {
      return null;
    }

    const needsMes = view !== 'consultar' && view !== 'gerar-das';
    const needsSync = view === 'consultar' || view === 'gerar-das';

    return (
      <>
        <HubStripPillSelect label="Ano" id="sn-hub-ano" value={ano} onChange={(e) => setAno(e.target.value)}>
          {ANOS.map((a) => (
            <option key={a} value={String(a)}>
              {a}
            </option>
          ))}
        </HubStripPillSelect>
        {needsMes && (
          <HubStripPillSelect label="Mês" id="sn-hub-mes" value={mes} onChange={(e) => setMes(e.target.value)}>
            {MESES.map((m) => (
              <option key={m.v} value={String(m.v)}>
                {m.l}
              </option>
            ))}
          </HubStripPillSelect>
        )}
        {needsSync && (
          <>
            <HubStripSep />
            <SincronizarReceitaButton
              compact
              onSync={handleSincronizarConsultar}
              loading={carregandoPainel}
              disabled={!empresaId}
              ultimaSincronizacao={painel?.sincronizadoEm || painel?.consultadoEm || null}
              aviso={painel?.semProcuracao ? 'Sem procuração e-CAC — resolva no e-CAC' : null}
            />
          </>
        )}
      </>
    );
  }, [
    embedded,
    empresaId,
    ano,
    mes,
    view,
    handleSincronizarConsultar,
    carregandoPainel,
    painel?.sincronizadoEm,
    painel?.consultadoEm,
    painel?.semProcuracao,
  ]);

  const snTabsNav = useMemo(() => (
    <nav className="sn-tabs sn-tabs--seg" aria-label="Funções PGDAS-D">
      {(embedded ? menuHub : menuCompleto).map((item) => (
        <button
          key={item.id}
          type="button"
          className={`sn-tab${view === item.id ? ' sn-tab--ativo' : ''}`}
          onClick={() => setView(item.id)}
        >
          {item.label}
          {item.fase > 1 && <span className="sn-tab__badge">fase {item.fase}</span>}
        </button>
      ))}
    </nav>
  ), [embedded, view]);

  useRegisterHubFiscalChrome(
    embedded && !!empresaId,
    null,
    snTabsNav,
    stripTrailing,
  );

  return (
    <div className={`sn-page${embedded ? ' sn-page--hub' : ' fis-page sn-page--wide'}`}>
      {!embedded && (
        <header className="fis-header">
          <h1 className="fis-title">Simples Nacional</h1>
        </header>
      )}

      <div className={embedded ? 'sn-hub-layout' : 'ctr-split'}>
        {!embedded && (
          <CarteiraRail
            regime="sn"
            selectedId={empresaId}
            onSelect={selecionarEmpresa}
            refreshKey={railRefresh}
            onData={handleRailData}
          />
        )}

        <section className={`ctr-work${embedded ? ' ctr-work--hub' : ' ui-scroll-y'}`}>
          {!empresaId && (
            <div className="ctr-vazio">
              <strong>Selecione uma empresa na carteira</strong>
              Clique numa empresa ao lado para abrir o painel PGDAS-D — declarações, guias DAS,
              débitos e DEFIS. As bolinhas mostram a situação de cada mês do ano.
            </div>
          )}

          {empresaId && (
            <>
            <div className={embedded ? 'sn-hub-body ui-scroll-y' : undefined}>
              {!embedded && (
                <div className="ctr-work__head">
                  <div>
                    <h2 className="ctr-work__nome">{nomeSel}</h2>
                    <p className="ctr-work__meta">
                      {cnpjSel ? `${formatCnpj(cnpjSel)} · ` : ''}
                      {municipioSel ? `${municipioSel} · ` : ''}
                      Simples Nacional
                    </p>
                  </div>
                  <div className="ctr-work__acoes">
                    <label className="ctr-ano">
                      Ano
                      <select value={ano} onChange={(e) => setAno(e.target.value)}>
                        {ANOS.map((a) => (
                          <option key={a} value={String(a)}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </label>
                    {proxima && (
                      <button
                        type="button"
                        className="fis-btn fis-btn--ghost fis-btn--sm"
                        title={`Ir para ${proxima.nomeFantasia || proxima.razaoSocial}`}
                        onClick={() => selecionarEmpresa(proxima)}
                      >
                        Próxima pendente →
                      </button>
                    )}
                  </div>
                </div>
              )}

              {empresaForaSn && (
                <div className="sn-view-aviso das-aviso-regime" role="status">
                  Esta empresa está como <strong>{empresaSel.regime_tributario}</strong>. O PGDAS-D é
                  do <strong>Simples Nacional</strong>. Dados podem ser históricos — use Apuração LP
                  para Lucro Presumido.
                </div>
              )}

              {!embedded && selRow && !selRow.mesRefPronto && (
                <div className={`ctr-alerta${atrasados.length ? ' ctr-alerta--late' : ''}`}>
                  <span>
                    {pendAtual && (
                      <>
                        Competência <strong>{refLabel}</strong> pendente
                        {faltam.length ? <> — falta: {faltam.join(', ')}</> : null}
                        {faltam.includes('DAS') ? <>. DAS vence {vencimentoDas(railRef)}</> : null}.
                      </>
                    )}
                    {selRow.pendenciasAno > 0 && (
                      <> Backlog no ano: {selRow.pendenciasAno} mês(es) em atraso ({atrasados.join(', ')}).</>
                    )}
                  </span>
                  <span className="ctr-alerta__acoes">
                    <button
                      type="button"
                      className="fis-btn fis-btn--sm"
                      onClick={() => setView('declarar')}
                    >
                      Declarar agora
                    </button>
                  </span>
                </div>
              )}

              {!embedded && selRow && selRow.mesRefPronto && selRow.pendenciasAno > 0 && (
                <div className="ctr-alerta ctr-alerta--warn-soft">
                  <span>
                    Competência <strong>{refLabel}</strong> em dia.
                    {' '}Backlog no ano: <strong>{selRow.pendenciasAno}</strong> mês(es) em atraso
                    {atrasados.length ? <> — {atrasados.join(', ')}</> : null}.
                  </span>
                </div>
              )}

              {!embedded && selRow && selRow.mesRefPronto && selRow.pendenciasAno === 0 && (
                <div className="ctr-alerta ctr-alerta--ok">
                  <span>
                    Tudo em dia — competência <strong>{refLabel}</strong> entregue.
                  </span>
                </div>
              )}

              {!embedded && snTabsNav}

              {(view === 'consultar' || view === 'gerar-das') && (
                <>
                  <FiscalToolbar className="sn-view-toolbar">
                    <span className="sn-view-toolbar__title">
                      {view === 'gerar-das' ? 'Gerar DAS' : 'Consultar Declarações'}
                      {painel?.mock && (
                        <span className="fis-tag fis-tag--demo">mock</span>
                      )}
                    </span>
                    {!embedded && (
                      <FiscalToolbarActions>
                        <SincronizarReceitaButton
                          onSync={handleSincronizarConsultar}
                          loading={carregandoPainel}
                          ultimaSincronizacao={painel?.sincronizadoEm || painel?.consultadoEm || null}
                          aviso={painel?.semProcuracao ? 'Sem procuração e-CAC — resolva no e-CAC' : null}
                        />
                      </FiscalToolbarActions>
                    )}
                  </FiscalToolbar>

                  <div className={`sn-view-card sn-panel${carregandoPainel && competencias.length ? ' sn-panel--loading' : ''}`}>
                    {carregandoPainel && competencias.length > 0 && (
                      <div className="sn-panel__overlay">Atualizando dados do Serpro…</div>
                    )}

                    {painel?.avisoPagamentos && (
                      <p className="fis-subtitle das-aviso-pagamentos">
                        Pagamentos (PAGTOWEB): {painel.avisoPagamentos}
                      </p>
                    )}

                    {Array.isArray(painel?.extratoFalhas) && painel.extratoFalhas.length > 0 && (
                      <p className="fis-subtitle das-aviso-pagamentos">
                        Valores de DAS pendentes por falha no extrato: {' '}
                        {painel.extratoFalhas.map((f) => {
                          const pa = String(f.periodoApuracao || '');
                          return pa.length === 6 ? `${pa.slice(4)}/${pa.slice(0, 4)}` : pa;
                        }).join(', ')}. Não representam imposto zero.
                      </p>
                    )}

                    {carregandoPainel && !competencias.length && (
                      <p className="fis-empty">Consultando Serpro…</p>
                    )}

                    {!carregandoPainel && painel && competencias.length === 0 && (
                      <p className="fis-empty">
                        Nenhuma declaração PGDAS-D em {painel.anoCalendario}.
                      </p>
                    )}

                    {competencias.length > 0 && (
                      <>
                        <div className="pla-toast-list">
                          {competencias.map((c) => (
                            <article
                              key={c.periodoApuracao}
                              className={`pla-toast${
                                periodoEmitindo === c.periodoApuracao ? ' pla-toast--emitindo' : ''
                              }`}
                            >
                              <div className="pla-toast__head">
                                <div>
                                  <h3 className="pla-toast__title">{c.competenciaLabel}</h3>
                                  <p className="pla-toast__meta">
                                    {c.operacao || '—'}
                                    {c.numeroDeclaracao ? ` · Dec. ${c.numeroDeclaracao}` : ''}
                                  </p>
                                </div>
                                <div className="pla-toast__actions">
                                  {(() => {
                                    const b = badgeDas(c);
                                    if (b.tipo === 'vencido') {
                                      return (
                                        <button
                                          type="button"
                                          className={b.cls}
                                          title={
                                            `DAS vencido${c.dataVencimento ? ` em ${formatDataBr(c.dataVencimento)}` : ''}. ` +
                                            'A API Serpro só reemite quando o débito entrar em cobrança — clique para abrir Débitos com o atalho do Portal do Simples Nacional.'
                                          }
                                          onClick={() => abrirDebitosSegundaVia(c)}
                                        >
                                          {b.texto}
                                        </button>
                                      );
                                    }
                                    return (
                                      <span
                                        className={b.cls}
                                        title={
                                          b.tipo === 'aberto'
                                            ? `DAS emitido, vence em ${formatDataBr(c.dataVencimento) || 'dia 20 do mês seguinte'}.`
                                            : b.tipo === 'conferir'
                                              ? 'Há guia paga E retificação posterior neste PA — confira no extrato se restou complemento a pagar.'
                                              : b.tipo === 'pago' && c.pagamento?.dataArrecadacao
                                                ? `Pago em ${formatDataBr(String(c.pagamento.dataArrecadacao).slice(0, 10))}.`
                                                : undefined
                                        }
                                      >
                                        {b.texto}
                                      </span>
                                    );
                                  })()}
                                  <button
                                    type="button"
                                    className="pla-icon-btn pla-icon-btn--recibo"
                                    title="Baixar recibo de transmissão (PDF Serpro)"
                                    aria-label="Baixar recibo de transmissão"
                                    disabled={!!carregandoDocs || !c.numeroDeclaracao}
                                    onClick={() => baixarDocumentos(c.periodoApuracao, 'recibo')}
                                  >
                                    {carregandoDocs === `${c.periodoApuracao}:recibo`
                                      ? '…'
                                      : SN_MENU_ICONS.recibo}
                                  </button>
                                  <button
                                    type="button"
                                    className="pla-icon-btn pla-icon-btn--declaracao"
                                    title="Baixar declaração PGDAS-D (PDF Serpro)"
                                    aria-label="Baixar declaração PGDAS-D"
                                    disabled={!!carregandoDocs || !c.numeroDeclaracao}
                                    onClick={() => baixarDocumentos(c.periodoApuracao, 'declaracao')}
                                  >
                                    {carregandoDocs === `${c.periodoApuracao}:declaracao`
                                      ? '…'
                                      : SN_MENU_ICONS.declaracao}
                                  </button>
                                  <button
                                    type="button"
                                    className="pla-icon-btn pla-icon-btn--extrato"
                                    title="Baixar extrato do DAS (PDF Serpro)"
                                    aria-label="Baixar extrato do DAS"
                                    disabled={!!carregandoDocs || !c.numeroDas}
                                    onClick={() => baixarExtrato(c.numeroDas, c.periodoApuracao)}
                                  >
                                    {carregandoDocs === `${c.periodoApuracao}:extrato`
                                      ? '…'
                                      : SN_MENU_ICONS.layers}
                                  </button>
                                  {c.numeroDas && c.status !== 'pago' && (
                                    <button
                                      type="button"
                                      className="pla-icon-btn pla-icon-btn--guia"
                                      title="Baixar guia DAS — 1ª via (boleto para pagamento)"
                                      aria-label="Baixar guia DAS"
                                      disabled={
                                        !!periodoEmitindo ||
                                        !!carregandoDocs ||
                                        !c.numeroDeclaracao
                                      }
                                      onClick={() => baixarGuiaDas(c.periodoApuracao, c)}
                                    >
                                      {periodoEmitindo === c.periodoApuracao
                                        ? '…'
                                        : SN_MENU_ICONS.guia}
                                    </button>
                                  )}
                                  {view === 'gerar-das' && c.status !== 'pago' && (
                                    <button
                                      type="button"
                                      className="fis-btn fis-btn--sm"
                                      disabled={!!periodoEmitindo || !c.numeroDeclaracao}
                                      onClick={() => acaoGuiaDas(c)}
                                    >
                                      {periodoEmitindo === c.periodoApuracao
                                        ? 'Baixando…'
                                        : (() => {
                                            const b = badgeDas(c);
                                            if (b.tipo === 'vencido') return '2ª via DAS';
                                            if (b.tipo === 'sem-das') return 'Gerar DAS';
                                            return 'Baixar guia DAS';
                                          })()}
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="pla-toast__grid">
                                <div>
                                  <span className="pla-toast__field-label">Transmissão</span>
                                  <span className="pla-toast__field-value">
                                    {formatDataHora(c.dataTransmissao)}
                                  </span>
                                </div>
                                <div>
                                  <span className="pla-toast__field-label">Nº DAS</span>
                                  <span className="pla-toast__field-value">
                                    {c.numeroDas || '—'}
                                  </span>
                                </div>
                                <div>
                                  <span className="pla-toast__field-label">Emissão DAS</span>
                                  <span className="pla-toast__field-value">
                                    {formatDataHora(c.dataEmissaoDas)}
                                  </span>
                                </div>
                                <div>
                                  <span className="pla-toast__field-label">Imposto principal</span>
                                  <span className="pla-toast__field-value pla-toast__field-value--accent">
                                    {formatMoeda(c.valorPrincipal ?? (c.pagamento ? null : c.valorDeclarado))}
                                  </span>
                                </div>
                                {[
                                  ['Multa', c.valorMulta],
                                  ['Juros', c.valorJuros],
                                  ['Total pago', c.valorTotalPago],
                                ].map(([rotulo, valor]) => (
                                  <div key={rotulo}>
                                    <span className="pla-toast__field-label">{rotulo}</span>
                                    <span className="pla-toast__field-value">{formatMoeda(valor)}</span>
                                  </div>
                                ))}
                              </div>
                            </article>
                          ))}
                        </div>
                        {painel?.consultadoEm && (
                          <p className="fis-subtitle" style={{ marginTop: 8, opacity: 0.75 }}>
                            Consultado em:{' '}
                            {new Date(painel.consultadoEm).toLocaleString('pt-BR')}
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {view === 'gerar-das' && guia && (
                    <div className="sn-view-result">
                      <h2 className="fis-sectiontitle">
                        Guia emitida — {guia.periodoApuracao}
                        {guia.mock && <span className="fis-tag fis-tag--demo">mock</span>}
                      </h2>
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
                          <button className="fis-btn" type="button" onClick={baixarPdfGuia}>
                            Baixar guia DAS (PDF)
                          </button>
                          {pdfUrl && (
                            <button
                              className="fis-btn fis-btn--ghost"
                              type="button"
                              onClick={() => window.open(pdfUrl, '_blank', 'noopener,noreferrer')}
                            >
                              Abrir PDF
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {view === 'declarar' && (
                <PgdasDeclararPanel
                  empresaId={empresaId}
                  ano={ano}
                  onAnoChange={setAno}
                  onErro={(msg) => {
                    const texto = String(msg || '').trim();
                    if (!texto) return;
                    notificarSerpro(texto, { tipo: 'error', titulo: 'PGDAS' });
                  }}
                  onSucesso={(msg) =>
                    notificarSerpro(msg, {
                      tipo: 'success',
                      titulo: 'Folha',
                      autoCloseMs: 6000,
                    })
                  }
                  onTransmitido={() => {
                    carregarPainel({ silencioso: true });
                    setRailRefresh((k) => k + 1);
                  }}
                />
              )}

              {view === 'debitos' && (
                <PgdasDebitosPanel
                  empresaId={empresaId}
                  empresaNome={nomeSel}
                  ano={ano}
                  preset={debitosPreset}
                  onErro={(msg) => {
                    const texto = String(msg || '').trim();
                    if (!texto) return;
                    notificarSerpro(texto, { tipo: 'error', titulo: 'Débitos' });
                  }}
                  onInfo={(msg, opts) => notificarSerpro(msg, { tipo: 'info', titulo: 'Débitos', ...opts })}
                  onSuccess={(msg) =>
                    notificarSerpro(msg, { tipo: 'success', titulo: 'Guia DAS', autoCloseMs: 8000 })
                  }
                />
              )}

              {view === 'auditoria' && (
                <>
                  {embedded ? (
                    <FiscalToolbar className="sn-view-toolbar">
                      <span className="sn-view-toolbar__title">Auditoria</span>
                    </FiscalToolbar>
                  ) : (
                    <FiscalToolbar>
                      <FiscalToolbarField label="Ano" htmlFor="sn-aud-ano" variant="ano">
                        <FiscalToolbarSelect
                          id="sn-aud-ano"
                          value={ano}
                          onChange={(e) => setAno(e.target.value)}
                        >
                          {ANOS.map((a) => (
                            <option key={a} value={String(a)}>
                              {a}
                            </option>
                          ))}
                        </FiscalToolbarSelect>
                      </FiscalToolbarField>
                      <FiscalToolbarField label="Mês" htmlFor="sn-aud-mes" variant="mes">
                        <FiscalToolbarSelect
                          id="sn-aud-mes"
                          value={mes}
                          onChange={(e) => setMes(e.target.value)}
                        >
                          {MESES.map((m) => (
                            <option key={m.v} value={String(m.v)}>
                              {m.l}
                            </option>
                          ))}
                        </FiscalToolbarSelect>
                      </FiscalToolbarField>
                    </FiscalToolbar>
                  )}
                  <PgdasAuditoriaCard
                    empresaId={empresaId}
                    ano={Number(ano)}
                    mes={Number(mes)}
                    refreshKey={auditoriaRefresh}
                    toolbarHost={embedded ? audToolbarHost : null}
                    toolbarInHead={embedded}
                    onCarteiraRefresh={handleCarteiraRefreshAuditoria}
                    onIrConfiguracao={onIrConfiguracao}
                    onSyncLoteConcluido={(data) => {
                      recarregarRailCarteira({ force: true });
                      setAuditoriaRefresh((k) => k + 1);
                      if (data?.resumo) {
                        notificarSerpro(
                          `Sync lote ${data.ano}: ${data.resumo.sincronizadas}/${data.resumo.competencias} competência(s)${data.resumo.erros ? ` · ${data.resumo.erros} erro(s)` : ''}.`,
                          { tipo: data.resumo.erros ? 'warn' : 'success', titulo: 'Auditoria SN', autoCloseMs: 12000 }
                        );
                      }
                    }}
                  />
                </>
              )}

              {view === 'receitas-opcao' && (
                <PgdasReceitasOpcaoPanel
                  empresaId={empresaId}
                  onErro={(msg) => notificarSerpro(msg, { tipo: 'error', titulo: 'Receitas anteriores' })}
                  onSalvo={() => {
                    notificarSerpro('Receitas anteriores à opção salvas.', {
                      tipo: 'success',
                      titulo: 'PGDAS',
                      autoCloseMs: 6000,
                    });
                  }}
                />
              )}

              {view === 'folha' && (
                <PgdasFolhaHistoricoPanel
                  empresaId={empresaId}
                  onErro={(msg) => notificarSerpro(msg, { tipo: 'error', titulo: 'Folha / Pró-labore' })}
                  onSalvo={() => {
                    notificarSerpro('Folha salva — a grade do Fator R já usa esses valores.', {
                      tipo: 'success',
                      titulo: 'Folha / Pró-labore',
                      autoCloseMs: 6000,
                    });
                  }}
                />
              )}

              {view === 'regime' && (
                <PgdasRegimeApuracaoPanel
                  empresaId={empresaId}
                  onErro={(msg) =>
                    notificarSerpro(msg, { tipo: 'error', titulo: 'Regime de apuração' })
                  }
                />
              )}

              {view === 'defis' && (
                <PgdasDefisPanel
                  empresaId={empresaId}
                  onErro={(msg) => notificarSerpro(msg, { tipo: 'error', titulo: 'DEFIS' })}
                />
              )}
            </div>
            </>
          )}
        </section>
      </div>

      <SerproFeedback items={feedbacks} onDismiss={dismissFeedback} />
      <ConfirmModal
        open={atualizacaoAberta}
        title="Atualizar declarações"
        message="Escolha de onde deseja atualizar os dados deste ano."
        detail={painel?.semProcuracao
          ? 'A última consulta deste CNPJ falhou por falta de procuração e-CAC. Consultar o Serpro novamente pode gerar cobrança e falhar.'
          : 'Atualizar pelo banco não tem custo. Atualizar pelo Serpro realiza consultas pagas e salva o resultado no banco.'}
        showConfirm={false}
        cancelLabel="Cancelar"
        loading={carregandoPainel}
        onCancel={() => setAtualizacaoAberta(false)}
      >
        <div className="confirm-modal__actions" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="confirm-modal__btn confirm-modal__btn--cancel"
            onClick={atualizarConsultarPeloBanco}
            disabled={carregandoPainel}
          >
            Atualizar pelo banco · R$ 0
          </button>
          <button
            type="button"
            className="confirm-modal__btn confirm-modal__btn--primary"
            onClick={atualizarConsultarPeloSerpro}
            disabled={carregandoPainel}
          >
            Atualizar pelo Serpro · consulta paga
          </button>
        </div>
      </ConfirmModal>
    </div>
  );
}
