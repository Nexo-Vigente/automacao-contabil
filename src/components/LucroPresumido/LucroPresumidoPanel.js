'use client';

import { useState, useMemo, useEffect, useRef, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { lerCompetenciaLembrada, gravarCompetenciaLembrada } from '@/lib/competenciaLembrada';
import { hubUrl } from '@/lib/hubRoutes';
import { nomeArquivoFiscal, TIPOS } from '@/utils/nomeArquivoFiscal';
import FiscalModulePage from '@/components/Fiscal/FiscalModulePage';
import SincronizarReceitaButton from '@/components/Fiscal/SincronizarReceitaButton';
import SerproFeedback from '@/components/Fiscal/SerproFeedback';
import CarteiraRail, {
  MESES_CURTOS,
  MESES_NOMES,
  competenciaReferencia,
  labelCompetencia,
  proximaPendente,
  tiposPendentes,
} from '@/components/Fiscal/CarteiraRail';
import {
  FiscalToolbar,
  FiscalToolbarField,
  FiscalToolbarSelect,
  FiscalToolbarActions,
} from '@/components/Fiscal/FiscalToolbar';
import ApuracaoAuditoriaCard from '@/components/Fiscal/ApuracaoAuditoriaCard';
import ConfirmarTransmissaoModal from '@/components/Fiscal/ConfirmarTransmissaoModal';
import { resolverPortalIss } from '@/lib/issPortalMunicipio';
import { useFiscalPage, formatCnpj } from '@/hooks/useFiscalPage';
import { nomeArquivoSimulacao } from '@/utils/nomeArquivoFiscal';
import '@/app/fiscal-modulos.css';
import '@/app/apuracao/apuracao.css';
import './LucroPresumidoHub.css';
import { useRegisterHubFiscalChrome } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripPillSelect, HubStripSep, HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import useTenantModulos from '@/hooks/useTenantModulos';
import { tenantTemModulo } from '@/lib/entitlements';

const MESES = [
  { v: 1, l: 'Janeiro' }, { v: 2, l: 'Fevereiro' }, { v: 3, l: 'Março' },
  { v: 4, l: 'Abril' }, { v: 5, l: 'Maio' }, { v: 6, l: 'Junho' },
  { v: 7, l: 'Julho' }, { v: 8, l: 'Agosto' }, { v: 9, l: 'Setembro' },
  { v: 10, l: 'Outubro' }, { v: 11, l: 'Novembro' }, { v: 12, l: 'Dezembro' },
];

const LP_MENU = [
  { id: 'principal', label: 'Lucro Presumido' },
  { id: 'auditoria', label: 'Auditoria' },
];

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function documentoBr(valor) {
  const doc = String(valor || '').replace(/\D/g, '');
  if (doc.length === 14) return doc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (doc.length === 11) return doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return doc || '';
}

function dataBr(valor) {
  if (!valor) return '—';
  const [y, m, d] = String(valor).slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : String(valor);
}

function pctLabel(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return `${(n * 100).toFixed(2).replace('.', ',')}%`;
}

function buildAnos() {
  const atual = new Date().getFullYear();
  const anos = [];
  for (let y = atual; y >= atual - 5; y -= 1) anos.push(y);
  return anos;
}

const REGIME_LABEL = {
  lucro_presumido: 'Lucro Presumido',
  simples_nacional: 'Simples Nacional',
  mei: 'MEI',
  lucro_real: 'Lucro Real',
};

function labelRegime(regime) {
  return REGIME_LABEL[regime] || String(regime || '').replace(/_/g, ' ');
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function pickSocioCpf(qsa) {
  if (!Array.isArray(qsa) || qsa.length === 0) return { cpf: '', nome: '', qualificacao: '' };
  for (const s of qsa) {
    const d = onlyDigits(s.cnpj_cpf_do_socio || s.cpf);
    if (d.length === 11) {
      return {
        cpf: d,
        nome: (s.nome_socio || s.nome || '').trim(),
        qualificacao: (s.qualificacao_socio || '').trim(),
      };
    }
  }
  const s = qsa[0];
  return {
    cpf: '',
    nome: (s?.nome_socio || '').trim(),
    qualificacao: (s?.qualificacao_socio || '').trim(),
  };
}

function downloadJson(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadTxt(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Preview na tela — omite dados do responsável (ficam só no arquivo baixado). */
function sanitizarJsonPreview(obj) {
  if (!obj) return null;
  const copy = JSON.parse(JSON.stringify(obj));
  if (copy?.DadosIniciais?.ResponsavelApuracao) {
    delete copy.DadosIniciais.ResponsavelApuracao;
  }
  return copy;
}

function resumoDebitosMit(mitJson) {
  if (!mitJson?.Debitos) return null;
  const d = mitJson.Debitos;
  const itens = [];
  const map = [
    ['Irpj', 'IRPJ'],
    ['Csll', 'CSLL'],
    ['PisPasep', 'PIS'],
    ['Cofins', 'COFINS'],
  ];
  for (const [chave, label] of map) {
    const lista = d[chave]?.ListaDebitos;
    if (!Array.isArray(lista)) continue;
    for (const item of lista) {
      if (item.ValorDebito > 0) {
        itens.push({ label, codigo: item.CodigoDebito, valor: item.ValorDebito });
      }
    }
  }
  return itens.length ? itens : null;
}

/** Cabeçalho da apuração — título, subtítulo e status sem repetir informação. */
function buildPreviewCabecalho(resultado) {
  if (!resultado) return null;

  const trimestre = resultado.trimestre;
  const subtituloParts = [`${trimestre}º trimestre`];
  if (resultado.fechamentoTrimestre) subtituloParts.push('fechamento IRPJ/CSLL');

  const semMovimento =
    Number(resultado.receita?.mes) === 0
    && Number(resultado.receita?.qtdNotasMes || 0) === 0;

  // Avisos de auditoria do faturamento (não-bloqueantes) ganham box destacado próprio.
  const avisosFaturamento = resultado.avisosFaturamento || [];
  const alertas = (resultado.validacoes?.alertas || []).filter((a) => {
    if (semMovimento && String(a).toLowerCase().includes('sem faturamento')) return false;
    if (avisosFaturamento.includes(a)) return false; // já exibidos no box de auditoria
    return true;
  });

  const entregas = [];
  if (resultado.transmitidoEm) entregas.push('MIT encerrado');
  if (resultado.dctfTransmitidoEm) entregas.push('DCTFWeb transmitida');
  else if (resultado.dctfPendente) entregas.push('DCTFWeb pendente');
  if (resultado.fechadoEm) entregas.push('Competência fechada');

  return {
    titulo: `${resultado.mesNome}/${resultado.ano}`,
    subtitulo: subtituloParts.join(' · '),
    semMovimento,
    movimentoLabel: semMovimento ? 'Sem movimento' : 'Com movimento',
    entregas,
    salvoEm: resultado.salvoEm
      ? new Date(resultado.salvoEm).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
      : null,
    alertas,
    avisosFaturamento,
  };
}

function faltaImportacaoFaturamento(erro, erroCode) {
  if (erroCode === 'FATURAMENTO_NAO_IMPORTADO') return true;
  return /n[aã]o importado/i.test(String(erro || ''));
}

function AlertaErroApuracao({ erro, erroCode, onIrFaturamento, ano, mes }) {
  if (!erro) return null;

  if (faltaImportacaoFaturamento(erro, erroCode) && typeof onIrFaturamento === 'function') {
    const mesLabel = MESES.find((m) => String(m.v) === String(mes))?.l || mes;
    return (
      <div className="fis-card apu-import-aviso">
        <p className="apu-import-aviso__titulo">
          Faturamento de {mesLabel}/{ano} não importado
        </p>
        <p className="apu-import-aviso__texto">
          Importe o arquivo da prefeitura na aba Faturamento antes de apurar.
          Mesmo sem notas, envie o TXT zerado.
        </p>
        <button
          type="button"
          className="fis-btn fis-btn--primary"
          onClick={() => onIrFaturamento({ ano, mes, abrirImport: true })}
        >
          Importar faturamento
        </button>
      </div>
    );
  }

  return (
    <div className="fis-alert fis-alert--error">
      <p className="fis-alert__text">{erro}</p>
    </div>
  );
}

/** Linha de recibo salvo (mesma fonte da Auditoria) — validar sem sair da tela. */
function ReciboRow({ doc, loading, onBaixar, tipo, semHint }) {
  const disponivel = !!doc?.downloadDisponivel;
  const nome = doc?.nomeDownload || doc?.nomeOriginal;
  return (
    <div className={`apu-recibo-row${disponivel ? ' apu-recibo-row--ok' : ''}`}>
      <span className="apu-recibo-row__label">
        <span className={`apu-recibo-dot${disponivel ? ' apu-recibo-dot--ok' : ''}`} aria-hidden />
        Recibo
      </span>
      {disponivel ? (
        <>
          <span className="apu-recibo-row__nome">{nome || 'Comprovante salvo'}</span>
          <button
            type="button"
            className="fis-btn fis-btn--sm"
            disabled={loading}
            onClick={() => onBaixar(tipo)}
          >
            {loading ? 'Baixando…' : 'Baixar recibo'}
          </button>
        </>
      ) : (
        <span className="apu-recibo-row__hint">{semHint}</span>
      )}
    </div>
  );
}

export default function LucroPresumidoPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
  onIrConfiguracao = null,
  onIrFaturamento = null,
}) {
  const { empresas, token } = useFiscalPage();
  const { modulos: tenantModulos } = useTenantModulos();
  const temAuditoria = tenantTemModulo(tenantModulos, 'auditoria');
  const searchParams = useSearchParams();
  const anos = useMemo(() => buildAnos(), []);
  const cpfResponsavelRef = useRef('');
  const hubEmpresaInitRef = useRef(null);

  const [empresaId, setEmpresaId] = useState(embedded && empresaIdFixo ? String(empresaIdFixo) : '');
  const refInicial = useMemo(() => competenciaReferencia(), []);
  const [ano, setAno] = useState(String(refInicial.ano));
  const [mes, setMes] = useState(String(refInicial.mes));
  const [nomeResponsavel, setNomeResponsavel] = useState('');
  const [cpfPendente, setCpfPendente] = useState(false);
  const [apurando, setApurando] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [gerandoMit, setGerandoMit] = useState(false);
  const [gerandoEfd, setGerandoEfd] = useState(false);
  const [transmitindo, setTransmitindo] = useState(false);
  const [transmitindoDctf, setTransmitindoDctf] = useState(false);
  const [confirmMit, setConfirmMit] = useState(false); // confirmar antes de transmitir
  const [confirmDctf, setConfirmDctf] = useState(false);
  const [resultado, setResultado] = useState(null);
  // Conferência: notas que compõem a receita do mês, buscadas a cada apuração/recalculo.
  const [notasConf, setNotasConf] = useState({ carregando: false, erro: '', notas: [], tomadas: [], canceladas: 0 });
  const [issAliqPct, setIssAliqPct] = useState('');
  const [salvandoIss, setSalvandoIss] = useState(false);
  const [mitPreview, setMitPreview] = useState(null);
  const [mitMeta, setMitMeta] = useState(null);
  const [efdResult, setEfdResult] = useState(null);
  const [transmitResult, setTransmitResult] = useState(null);
  const [dctfResult, setDctfResult] = useState(null);
  const [erro, setErro] = useState('');
  const [erroCode, setErroCode] = useState('');
  const [erroMit, setErroMit] = useState('');
  const [erroDctf, setErroDctf] = useState('');
  const [erroGuiaDctf, setErroGuiaDctf] = useState('');
  const [dctfStatus, setDctfStatus] = useState(null);
  const [dctfStatusLoading, setDctfStatusLoading] = useState(false);
  const [gerandoGuiaDctf, setGerandoGuiaDctf] = useState(false);
  const [baixandoDctf, setBaixandoDctf] = useState('');
  const [guiaDctfOk, setGuiaDctfOk] = useState('');
  const [railLinhas, setRailLinhas] = useState([]);
  const [railRef, setRailRef] = useState(null);
  const [railRefresh, setRailRefresh] = useState(0);
  const [auditoriaRefresh, setAuditoriaRefresh] = useState(0);
  const [audToolbarHost, setAudToolbarHost] = useState(null);
  const [view, setView] = useState('principal');
  const [feedbacks, setFeedbacks] = useState([]);
  const [auditoriaDocs, setAuditoriaDocs] = useState([]);
  const [baixandoRecibo, setBaixandoRecibo] = useState('');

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
          codigo_municipio_ibge: cartao.codigo_municipio_ibge,
        }
      : null);

  useEffect(() => {
    if (view !== 'auditoria') setAudToolbarHost(null);
  }, [view]);

  useEffect(() => {
    if (embedded && empresaIdFixo) {
      setEmpresaId(String(empresaIdFixo));
      return;
    }
    const emp = searchParams.get('empresa');
    if (emp) setEmpresaId(emp);
    const a = searchParams.get('ano');
    if (a) setAno(a);
    const m = searchParams.get('mes');
    if (m) setMes(m);
    const aba = searchParams.get('aba');
    if (aba) {
      if (['apuracao', 'mit', 'efd', 'iss'].includes(aba)) setView('principal');
      else if (LP_MENU.some((item) => item.id === aba)) setView(aba);
    }
  }, [searchParams, embedded, empresaIdFixo]);

  const handleRailData = useCallback((payload) => {
    setRailLinhas(payload.linhas || []);
    setRailRef(payload.ref || null);
  }, []);

  const recarregarRailCarteira = useCallback(({ force = false } = {}) => {
    if (!embedded || !empresaId || !token) return;
    const ref = competenciaReferencia();
    const opts = { regime: 'lp', refMes: ref.mes, refAno: ref.ano };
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
  }, [embedded, empresaId, token, handleRailData]);

  const handleCarteiraRefreshAuditoria = useCallback(() => {
    recarregarRailCarteira({ force: true });
  }, [recarregarRailCarteira]);

  useEffect(() => {
    if (!embedded || !empresaId || !token) return;
    // Hub: sempre busca carteira fresca (bolinhas = auditoria); cache só p/ flash instantâneo.
    return recarregarRailCarteira({ force: true });
  }, [embedded, empresaId, token, railRefresh, recarregarRailCarteira]);

  useEffect(() => {
    if (!embedded || !empresaId || !railRef?.ano || !railRef?.mes) return;
    if (hubEmpresaInitRef.current === String(empresaId)) return;
    hubEmpresaInitRef.current = String(empresaId);
    const lembrada = lerCompetenciaLembrada('lucro', empresaId);
    setAno(lembrada?.ano || String(railRef.ano));
    setMes(lembrada?.mes || String(railRef.mes));
  }, [embedded, empresaId, railRef?.ano, railRef?.mes]);

  useEffect(() => {
    // Só grava depois que a competência inicial desta empresa já foi definida.
    if (!embedded || !empresaId || hubEmpresaInitRef.current !== String(empresaId)) return;
    gravarCompetenciaLembrada('lucro', empresaId, ano, mes);
  }, [embedded, empresaId, ano, mes]);

  useEffect(() => {
    if (embedded) return;
    if (!railRef?.ano || !railRef?.mes) return;
    if (searchParams.get('ano') || searchParams.get('mes')) return;
    setAno(String(railRef.ano));
    setMes(String(railRef.mes));
  }, [embedded, railRef?.ano, railRef?.mes, searchParams]);

  useEffect(() => {
    // View auditoria: só card de docs (/fiscal/auditoria). /salva exige lucro_presumido.
    if (view === 'auditoria') return;
    if (!empresaId || !ano || !mes) {
      setResultado(null);
      return;
    }
    let cancel = false;
    const cached = contabilService.getApuracaoSalvaCache(empresaId, ano, mes);
    if (cached?.apurada) {
      setResultado(cached);
      if (cached.responsavel?.nome) setNomeResponsavel(cached.responsavel.nome);
    } else {
      setResultado(null);
    }
    contabilService
      .getApuracaoSalva(empresaId, ano, mes, {
        onRevalidate: (res) => {
          if (cancel) return;
          if (res?.apurada) {
            setResultado(res);
            if (res.responsavel?.nome) setNomeResponsavel(res.responsavel.nome);
          } else {
            setResultado(null);
          }
        },
      })
      .then((res) => {
        if (cancel) return;
        if (res?.apurada) {
          setResultado(res);
          if (res.responsavel?.nome) setNomeResponsavel(res.responsavel.nome);
        } else {
          setResultado(null);
        }
      })
      .catch(() => {
        if (!cancel && !cached?.apurada) setResultado(null);
      });
    return () => { cancel = true; };
  }, [empresaId, ano, mes, view]);

  const carregarDctfStatus = useCallback(async ({ force = false, sync = false } = {}) => {
    if (!empresaId || !ano || !mes) {
      setDctfStatus(null);
      return;
    }
    const cached = contabilService.getDctfwebStatusCache(empresaId, ano, mes);
    if (cached) setDctfStatus(cached);
    if (!cached) setDctfStatusLoading(true);
    try {
      const st = await contabilService.getDctfwebStatus(empresaId, ano, mes, {
        force,
        sync,
        onRevalidate: (fresh) => setDctfStatus(fresh),
      });
      setDctfStatus(st);
      if (st?.dctfTransmitidoEm) {
        setResultado((prev) => (
          prev
            ? {
              ...prev,
              dctfTransmitidoEm: st.dctfTransmitidoEm,
              dctfNumeroRecibo: st.numeroRecibo,
              dctfPendente: st.aplica && !st.dctfTransmitido,
            }
            : prev
        ));
      }
    } catch {
      if (!cached) setDctfStatus(null);
    } finally {
      setDctfStatusLoading(false);
    }
  }, [empresaId, ano, mes]);

  useEffect(() => {
    if (view === 'auditoria' || !empresaId || !ano || !mes) return;
    carregarDctfStatus();
  }, [view, empresaId, ano, mes, carregarDctfStatus, auditoriaRefresh]);

  // Recibos salvos (mesma fonte da Auditoria) — para exibir MIT/EFD na própria tela.
  useEffect(() => {
    if (view === 'auditoria' || !empresaId || !ano || !mes) {
      setAuditoriaDocs([]);
      return;
    }
    let cancel = false;
    const aplicar = (data) => { if (!cancel) setAuditoriaDocs(data?.documentos || []); };
    const cached = contabilService.getAuditoriaLpCache(empresaId, ano, mes);
    if (cached) aplicar(cached);
    contabilService
      .getAuditoriaLp(empresaId, ano, mes, { onRevalidate: aplicar })
      .then(aplicar)
      .catch(() => { if (!cancel && !cached) setAuditoriaDocs([]); });
    return () => { cancel = true; };
  }, [view, empresaId, ano, mes, auditoriaRefresh]);

  async function baixarReciboAuditoria(tipo) {
    if (!empresaId || !ano || !mes || baixandoRecibo) return;
    setBaixandoRecibo(tipo);
    try {
      const { blob, filename } = await contabilService.downloadAuditoriaLp(empresaId, ano, mes, tipo);
      await contabilService.triggerDownloadBlob({ blob, filename, fallback: `${tipo}-${mes}-${ano}.pdf` });
    } catch (err) {
      setErro(err.message || 'Erro ao baixar recibo.');
    } finally {
      setBaixandoRecibo('');
    }
  }

  const docMit = auditoriaDocs.find((d) => d.tipo === 'mit');
  const docEfd = auditoriaDocs.find((d) => d.tipo === 'efd');

  function limparResultados() {
    setResultado(null);
    setMitPreview(null);
    setMitMeta(null);
    setTransmitResult(null);
    setDctfResult(null);
    setEfdResult(null);
    setErro('');
    setErroCode('');
    setErroMit('');
    setErroDctf('');
    setErroGuiaDctf('');
    setDctfStatus(null);
    setGuiaDctfOk('');
  }

  function selecionarEmpresa(row) {
    if (!row?.empresaId) return;
    const id = String(row.empresaId);
    setEmpresaId(id);
    limparResultados();
    if (railRef) {
      setAno(String(railRef.ano));
      setMes(String(railRef.mes));
      handleApurar(id, railRef.ano, railRef.mes);
    }
  }

  useEffect(() => {
    if (!empresaId) {
      cpfResponsavelRef.current = '';
      setNomeResponsavel('');
      setCpfPendente(false);
      return;
    }
    // O CPF pendente vem sempre do QSA atual da empresa (não da apuração salva,
    // que guarda o estado da época). Revalida para pegar edição recente do QSA.
    let ativo = true;
    cpfResponsavelRef.current = '';
    setCpfPendente(true);
    const aplicarSocio = (emp) => {
      if (!ativo) return;
      const socio = pickSocioCpf(emp?.qsa);
      cpfResponsavelRef.current = socio.cpf || '';
      setNomeResponsavel(socio.nome || '');
      setCpfPendente(!socio.cpf);
    };
    contabilService
      .getEmpresaDetalhes(empresaId, { onRevalidate: aplicarSocio })
      .then(aplicarSocio)
      .catch(() => {
        if (!ativo) return;
        cpfResponsavelRef.current = '';
        setNomeResponsavel('');
        setCpfPendente(true);
      });
    return () => { ativo = false; };
  }, [empresaId]);

  function cpfParaApi() {
    return cpfResponsavelRef.current;
  }

  const confComp = resultado?.competencia || null;
  const confStamp = resultado?.salvoEm || resultado?.apuradoEm || null;
  useEffect(() => {
    if (!empresaId || !confComp) { setNotasConf({ carregando: false, erro: '', notas: [], tomadas: [], canceladas: 0 }); return undefined; }
    let cancel = false;
    const a = Number(String(confComp).slice(0, 4));
    const m = Number(String(confComp).slice(4, 6));
    setNotasConf((prev) => ({ ...prev, carregando: true, erro: '' }));
    contabilService.getFaturamentoMes(empresaId, a, m, { force: true })
      .then((r) => {
        if (cancel) return;
        const todas = Array.isArray(r?.notas) ? r.notas : [];
        // Mesmo critério da apuração: emitida, ativa, não "só contábil".
        const entram = todas.filter((n) => n.situacao !== 'cancelada' && !n.apenasContabil && n.impactaFaturamento !== false);
        setNotasConf({
          carregando: false,
          erro: '',
          notas: entram,
          // Tomadas (a empresa é a cliente): só para conferência, fora da receita.
          tomadas: (Array.isArray(r?.tomadas) ? r.tomadas : []).filter((n) => n.situacao !== 'cancelada'),
          canceladas: Number(r?.resumo?.quantidadeCanceladas) || todas.filter((n) => n.situacao === 'cancelada').length,
        });
      })
      .catch((e) => {
        if (!cancel) setNotasConf({ carregando: false, erro: e?.message || 'Não foi possível carregar as notas.', notas: [], tomadas: [], canceladas: 0 });
      });
    return () => { cancel = true; };
  }, [empresaId, confComp, confStamp]);

  async function handleApurar(empId = empresaId, a = ano, m = mes) {
    if (!empId || !a || !m) return;
    setApurando(true);
    setErro('');
    setErroCode('');
    setResultado(null);
    setMitPreview(null);
    setMitMeta(null);
    setEfdResult(null);
    setTransmitResult(null);
    try {
      const res = await contabilService.apurarLp(empId, a, m);
      setResultado({
        ...res,
        apurada: true,
        salvoEm: res.salvoEm || res.apuradoEm || new Date().toISOString(),
      });
      if (res.responsavel?.nome) setNomeResponsavel(res.responsavel.nome);
    } catch (err) {
      setErro(err.message || 'Erro ao apurar.');
      setErroCode(err.code || '');
    } finally {
      setApurando(false);
    }
  }

  async function salvarIssAliquota() {
    if (!empresaId || salvandoIss) return;
    setSalvandoIss(true);
    setErro('');
    setErroCode('');
    try {
      await contabilService.definirIssAliquotaLp(empresaId, issAliqPct);
      await handleApurar(empresaId, ano, mes);
    } catch (err) {
      setErro(err.message || 'Erro ao salvar alíquota de ISS.');
    } finally {
      setSalvandoIss(false);
    }
  }

  useEffect(() => {
    const iss = resultado?.impostos?.iss;
    if (iss && iss.aliquotaCadastrada && Number(iss.aliquota) > 0) {
      const pct = Math.round(Number(iss.aliquota) * 10000) / 100;
      setIssAliqPct(String(pct).replace('.', ','));
    } else {
      setIssAliqPct('');
    }
  }, [resultado]);

  async function gerarRelatorioPdf() {
    if (!empresaId || !ano || !mes || gerandoPdf) return;
    setGerandoPdf(true);
    setErro('');
    setErroCode('');
    try {
      const { blob, nomeArquivo } = await contabilService.gerarApuracaoRelatorioPdf(empresaId, ano, mes);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nomeArquivo || nomeArquivoSimulacao(empresaSel || nomeSel, ano, mes);
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErro(err.message || 'Erro ao gerar relatório PDF.');
    } finally {
      setGerandoPdf(false);
    }
  }

  async function handleGerarMit() {
    if (!empresaId || !ano || !mes) return;
    setGerandoMit(true);
    setErroMit('');
    try {
      const res = await contabilService.gerarMitJson(empresaId, ano, mes, cpfParaApi());
      setMitPreview(res.mitJson);
      setMitMeta({
        semMovimento: res.semMovimento,
        nomeArquivo: res.nomeArquivo,
        observacao: res.observacaoMit,
      });
      if (!resultado) setResultado(res.apuracao);
    } catch (err) {
      setErroMit(err.message || 'Erro ao gerar MIT JSON.');
    } finally {
      setGerandoMit(false);
    }
  }

  async function handleGerarEfd() {
    if (!empresaId || !ano || !mes) return;
    setGerandoEfd(true);
    setErro('');
    setErroCode('');
    setEfdResult(null);
    try {
      const res = await contabilService.gerarEfdContribuicoes(empresaId, ano, mes);
      setEfdResult(res);
    } catch (err) {
      setErro(err.message || 'Erro ao gerar EFD-Contribuições.');
    } finally {
      setGerandoEfd(false);
    }
  }

  async function handleTransmitir() {
    if (!empresaId || !ano || !mes) return;
    setTransmitindo(true);
    setErroMit('');
    setTransmitResult(null);
    setDctfResult(null);
    try {
      const res = await contabilService.transmitirMit(empresaId, ano, mes, cpfParaApi());
      setTransmitResult(res);
      setResultado((prev) => (
        prev
          ? {
            ...prev,
            transmitidoEm: res.transmitidoEm,
            dctfPendente: !!res.dctfPendente,
            dctfTransmitidoEm: res.dctfAutomatica ? res.transmitidoEm : prev.dctfTransmitidoEm,
          }
          : prev
      ));
      setRailRefresh((k) => k + 1);
      setAuditoriaRefresh((k) => k + 1);
      if (res.semMovimento) {
        try {
          const { blob, filename } = await contabilService.downloadAuditoriaLp(empresaId, ano, mes, 'mit');
          await contabilService.triggerDownloadBlob({ blob, filename, fallback: `mit-${mes}-${ano}.pdf` });
        } catch {
          setErroMit('O MIT foi transmitido. O PDF para o cliente não baixou. Use Baixar recibo.');
        }
      }
    } catch (err) {
      setErroMit(err.message || 'Erro ao transmitir MIT.');
      setTransmitResult(null);
    } finally {
      setTransmitindo(false);
    }
  }

  async function handleTransmitirDctf() {
    if (!empresaId || !ano || !mes) return;
    setTransmitindoDctf(true);
    setErroDctf('');
    setDctfResult(null);
    try {
      const res = await contabilService.transmitirDctfweb(empresaId, ano, mes);
      setDctfResult(res);
      setResultado((prev) => (
        prev
          ? {
            ...prev,
            dctfTransmitidoEm: res.transmitidoEm,
            dctfNumeroRecibo: res.numeroRecibo,
            dctfPendente: false,
          }
          : prev
      ));
      setAuditoriaRefresh((k) => k + 1);
      await carregarDctfStatus();
    } catch (err) {
      setErroDctf(err.message || 'Erro ao transmitir DCTFWeb.');
      setDctfResult(null);
    } finally {
      setTransmitindoDctf(false);
    }
  }

  async function handleGerarGuiaDctf() {
    if (!empresaId || !ano || !mes) return;
    setGerandoGuiaDctf(true);
    setErroGuiaDctf('');
    setGuiaDctfOk('');
    try {
      const guiaRes = await contabilService.gerarGuiaDctfweb(empresaId, ano, mes);
      await carregarDctfStatus();
      if (guiaRes?.acumulada) {
        const aviso = guiaRes.mensagemUsuario || 'Saldo acumulado. A Receita não emitiu a DARF.';
        setGuiaDctfOk(aviso);
        setAuditoriaRefresh((k) => k + 1);
        if (guiaRes.comprovanteDisponivel !== false) {
          const { blob, filename } = await contabilService.downloadDctfwebPdf(empresaId, ano, mes, 'acumulado');
          const nome = filename
            || dctfStatus?.arquivos?.acumulado?.nomeDownload
            || nomeArquivoFiscal('impostolucro-saldo-acumulado', empresaSel || nomeSel, ano, mes);
          downloadBlob(nome, blob);
        }
        return;
      }
      const { blob, filename } = await contabilService.downloadDctfwebPdf(empresaId, ano, mes, 'guia');
      const nome =
        filename ||
        guiaRes?.arquivo?.nomeDownload ||
        dctfStatus?.arquivos?.guia?.nomeDownload ||
        nomeArquivoFiscal(TIPOS.IMPOSTO_GUIA, empresaSel || nomeSel, ano, mes);
      downloadBlob(nome, blob);
      setGuiaDctfOk('Guia DARF gerada no Serpro e baixada para o seu computador.');
    } catch (err) {
      setErroGuiaDctf(err.message || 'Erro ao gerar guia DARF.');
    } finally {
      setGerandoGuiaDctf(false);
    }
  }

  async function handleBaixarDctf(tipo) {
    if (!empresaId || !ano || !mes) return;
    setBaixandoDctf(tipo);
    setErroGuiaDctf('');
    try {
      const { blob, filename } = await contabilService.downloadDctfwebPdf(empresaId, ano, mes, tipo);
      const tipoDoc = tipo === 'guia' ? TIPOS.IMPOSTO_GUIA : TIPOS.IMPOSTO_RECIBO;
      const nome =
        filename ||
        dctfStatus?.arquivos?.[tipo]?.nomeDownload ||
        nomeArquivoFiscal(tipoDoc, empresaSel || nomeSel, ano, mes);
      downloadBlob(nome, blob);
    } catch (err) {
      setErroGuiaDctf(err.message || 'Erro ao baixar arquivo.');
    } finally {
      setBaixandoDctf('');
    }
  }

  // Sem movimento (zerado) → a DCTFWeb é transmitida AUTOMÁTICA pelo Serpro junto do MIT,
  // NÃO há débito nem guia DARF. Não mostrar o pipeline "com débitos / gerar guia".
  const dctfSemMovimento = (
    dctfStatus?.semMovimento === true
    || resultado?.semMovimento === true
    || transmitResult?.semMovimento === true
    || transmitResult?.dctfAutomatica === true
  );
  const dctfAplica = dctfStatus
    // Backend é a fonte da verdade: aplica = MIT transmitido && COM movimento.
    ? !!dctfStatus.aplica
    // Antes de carregar o status, heurística (com guarda de sem-movimento).
    : !!(
        resultado?.transmitidoEm
        && !dctfSemMovimento
        && (Number(resultado?.receita?.mes) > 0 || resultado?.dctfTransmitidoEm)
      );
  const dctfTransmitido = !!(dctfStatus?.dctfTransmitido || resultado?.dctfTransmitidoEm);
  const dctfPendente = dctfAplica && !dctfTransmitido;
  const temRecibo = !!dctfStatus?.arquivos?.recibo?.disponivel;
  const temGuia = !!dctfStatus?.arquivos?.guia?.disponivel;
  const guiaAcumulada = temGuia ? null : (dctfStatus?.guiaAcumulada || null);
  const previaAcumulado = guiaAcumulada ? null : (dctfStatus?.previaAcumulado || null);
  const temComprovanteAcumulado = !!dctfStatus?.arquivos?.acumulado?.disponivel;
  const saldosDeOutrosMeses = (dctfStatus?.saldosAbertos || []).filter(
    (item) => item.competencia && item.competencia !== dctfStatus?.competencia
  );
  const mitTransmitido = !!(resultado?.transmitidoEm || transmitResult?.transmitidoEm);

  const imp = resultado?.impostos;
  const debitosMitPreview = mitPreview ? resumoDebitosMit(mitPreview) : null;
  const previewCab = resultado ? buildPreviewCabecalho(resultado) : null;
  const jaApurado = !!(
    resultado
    && String(resultado.mes ?? '') === String(mes)
    && String(resultado.ano ?? '') === String(ano)
    && (resultado.apurada || resultado.salvoEm || resultado.apuradoEm)
  );

  const selRow = railLinhas.find((r) => String(r.empresaId) === String(empresaId));
  const proxima = proximaPendente(railLinhas, empresaId);
  const refLabel = labelCompetencia(railRef);
  const competenciaRefStr = railRef ? `${railRef.ano}${String(railRef.mes).padStart(2, '0')}` : '';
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
  const regimeSel = selRow?.regime || empresaSel?.regime_tributario || 'lucro_presumido';
  const portalIss = resolverPortalIss({
    codigo_municipio_ibge: empresaSel?.codigo_municipio_ibge,
    municipio: selRow?.municipio || empresaSel?.municipio,
    uf: selRow?.uf || empresaSel?.uf,
  });

  const menuHub = LP_MENU.filter((item) => item.id !== 'auditoria');
  const menuCompleto = useMemo(
    () => LP_MENU.filter((item) => item.id !== 'auditoria' || temAuditoria),
    [temAuditoria],
  );

  useEffect(() => {
    if (view === 'auditoria' && !temAuditoria) {
      setView('principal');
    }
  }, [view, temAuditoria]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId) return null;

    if (view === 'auditoria') {
      return (
        <>
          <HubStripPillSelect label="Ano" id="lp-aud-hub-ano" value={ano} onChange={(e) => setAno(e.target.value)}>
            {anos.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </HubStripPillSelect>
          <HubStripPillSelect label="Mês" id="lp-aud-hub-mes" value={mes} onChange={(e) => setMes(e.target.value)}>
            {MESES.map((m) => (
              <option key={m.v} value={m.v}>
                {m.l}
              </option>
            ))}
          </HubStripPillSelect>
          <HubStripSep />
          <div
            ref={setAudToolbarHost}
            className="eh-l3-trailing__aud-slot lp-hub-statusbar__aud-slot"
            aria-label="Ações da auditoria"
          />
        </>
      );
    }

    return (
      <>
        {jaApurado ? (
          <>
            <HubStripChipButton disabled title="Apuração já salva para este mês">
              Já apurado
            </HubStripChipButton>
            <HubStripChipButton
              disabled={!empresaId || apurando}
              title="Recalcular impostos com faturamento atual"
              onClick={() => handleApurar()}
            >
              {apurando ? 'Recalculando…' : 'Recalcular'}
            </HubStripChipButton>
          </>
        ) : (
          <HubStripChipButton
            gold
            disabled={!empresaId || apurando}
            onClick={() => handleApurar()}
          >
            {apurando ? 'Apurando…' : 'Apurar'}
          </HubStripChipButton>
        )}
        <HubStripChipButton
          disabled={!empresaId || gerandoPdf || !jaApurado}
          title="Gera PDF da simulação com a marca da contabilidade"
          onClick={gerarRelatorioPdf}
        >
          {gerandoPdf ? 'Gerando…' : 'PDF'}
        </HubStripChipButton>
        <HubStripSep />
        <HubStripPillSelect label="Ano" id="lp-hub-ano" value={ano} onChange={(e) => setAno(e.target.value)}>
          {anos.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </HubStripPillSelect>
        <HubStripPillSelect label="Mês" id="lp-hub-mes" value={mes} onChange={(e) => setMes(e.target.value)}>
          {MESES.map((m) => (
            <option key={m.v} value={m.v}>
              {m.l}
            </option>
          ))}
        </HubStripPillSelect>
        <HubStripSep />
        <SincronizarReceitaButton
          compact
          onSync={() => carregarDctfStatus({ sync: true })}
          loading={dctfStatusLoading}
          disabled={!empresaId}
          ultimaSincronizacao={null}
        />
      </>
    );
  }, [
    embedded,
    empresaId,
    ano,
    mes,
    anos,
    view,
    jaApurado,
    apurando,
    gerandoPdf,
    handleApurar,
    gerarRelatorioPdf,
    dctfStatusLoading,
    carregarDctfStatus,
  ]);

  const lpTabsNav = useMemo(() => {
    const items = embedded ? menuHub : menuCompleto;
    if (items.length <= 1) return null;
    return (
      <nav className="lp-tabs" aria-label="Funções Lucro Presumido">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`lp-tab${view === item.id ? ' lp-tab--ativo' : ''}`}
            onClick={() => setView(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
    );
  }, [embedded, view, menuHub, menuCompleto]);

  useRegisterHubFiscalChrome(
    embedded && !!empresaId,
    null,
    lpTabsNav,
    stripTrailing,
  );

  const pageBody = (
    <div className={embedded ? 'lp-hub-layout' : 'ctr-split apu-page-split'}>
      {!embedded && (
        <CarteiraRail
          regime="lp"
          selectedId={empresaId}
          onSelect={selecionarEmpresa}
          refreshKey={railRefresh}
          onData={handleRailData}
        />
      )}

      <section className={`ctr-work apu-work-panel${embedded ? ' ctr-work--hub' : ''}`}>
          {!empresaId && (
            <div className="ctr-vazio">
              <strong>Selecione uma empresa na carteira</strong>
              Clique numa empresa ao lado para apurar a competência do mês — MIT, EFD-Contribuições
              e e-Social. As bolinhas mostram a situação de cada mês do ano.
            </div>
          )}

          {empresaId && (
            <>
            <div className={embedded ? 'lp-hub-body ui-scroll-y' : undefined}>
              {!embedded && (
              <div className="apu-work-chrome">
              <div className="ctr-work__head">
                <div>
                  <h2 className="ctr-work__nome">{nomeSel}</h2>
                  <p className="ctr-work__meta">
                    {cnpjSel ? `${formatCnpj(cnpjSel)} · ` : ''}
                    {municipioSel ? `${municipioSel} · ` : ''}
                    {labelRegime(regimeSel)}
                  </p>
                </div>
                <div className="ctr-work__acoes">
                  {selRow?.obrigacoes?.esocial?.aplica && (
                    <Link
                      href={hubUrl({
                        tab: 'esocial',
                        empresa: empresaId,
                        competencia: competenciaRefStr || undefined,
                      })}
                      className="fis-btn fis-btn--ghost fis-btn--sm"
                      title="Abrir módulo e-Social"
                    >
                      e-Social
                    </Link>
                  )}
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

              {!embedded && selRow && !selRow.mesRefPronto && (
                <div className={`ctr-alerta${atrasados.length ? ' ctr-alerta--late' : ''}`}>
                  <span>
                    Competência <strong>{refLabel}</strong> pendente
                    {faltam.length ? <> — falta: {faltam.join(', ')}</> : null}.
                    {selRow.pendenciasAno > 0 && (
                      <> Backlog no ano: {selRow.pendenciasAno} mês(es) em atraso ({atrasados.join(', ')}).</>
                    )}
                  </span>
                  <span className="ctr-alerta__acoes">
                    {railRef && (
                      <button
                        type="button"
                        className="fis-btn fis-btn--sm"
                        disabled={apurando}
                        onClick={() => {
                          setAno(String(railRef.ano));
                          setMes(String(railRef.mes));
                          handleApurar(empresaId, railRef.ano, railRef.mes);
                        }}
                      >
                        Apurar {refLabel}
                      </button>
                    )}
                  </span>
                </div>
              )}

              {!embedded && selRow && selRow.mesRefPronto && selRow.pendenciasAno > 0 && (
                <div className="ctr-alerta ctr-alerta--warn-soft">
                  <span>
                    Competência <strong>{refLabel}</strong> em dia
                    {selRow.mesRefOk ? ' (apuração fechada)' : ' (auditoria ok — falta fechar)'}.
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

              {!embedded && lpTabsNav}

              {!embedded && (
                <FiscalToolbar>
                  <FiscalToolbarField label="Ano" htmlFor="apu-ano" variant="ano">
                    <FiscalToolbarSelect id="apu-ano" value={ano} onChange={(e) => setAno(e.target.value)}>
                      {anos.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </FiscalToolbarSelect>
                  </FiscalToolbarField>
                  <FiscalToolbarField label="Mês" htmlFor="apu-mes" variant="mes">
                    <FiscalToolbarSelect id="apu-mes" value={mes} onChange={(e) => setMes(e.target.value)}>
                      {MESES.map((m) => (
                        <option key={m.v} value={m.v}>
                          {m.l}
                        </option>
                      ))}
                    </FiscalToolbarSelect>
                  </FiscalToolbarField>
                  {view !== 'auditoria' && (
                    <FiscalToolbarActions>
                      <button
                        type="button"
                        className="fis-btn fis-btn--ghost"
                        disabled={!empresaId || gerandoPdf || !jaApurado}
                        title="Gera PDF da simulação com a marca da contabilidade"
                        onClick={gerarRelatorioPdf}
                      >
                        {gerandoPdf ? 'Gerando…' : 'PDF'}
                      </button>
                      {jaApurado ? (
                        <>
                          <button
                            type="button"
                            className="fis-btn fis-btn--primary"
                            disabled
                            title="Apuração já salva para este mês"
                          >
                            Já apurado
                          </button>
                          <button
                            type="button"
                            className="fis-btn fis-btn--ghost"
                            disabled={!empresaId || apurando}
                            title="Recalcular impostos com faturamento atual"
                            onClick={() => handleApurar()}
                          >
                            {apurando ? 'Recalculando…' : 'Recalcular'}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="fis-btn fis-btn--primary"
                          disabled={!empresaId || apurando}
                          onClick={() => handleApurar()}
                        >
                          {apurando ? 'Apurando…' : 'Apurar'}
                        </button>
                      )}
                      <SincronizarReceitaButton
                        onSync={() => carregarDctfStatus({ sync: true })}
                        loading={dctfStatusLoading}
                        disabled={!empresaId}
                        ultimaSincronizacao={null}
                      />
                    </FiscalToolbarActions>
                  )}
                </FiscalToolbar>
              )}

              </div>
              )}

              <div className={embedded ? undefined : 'apu-work-scroll apu-scroll-y'}>

              {view !== 'auditoria' && (
                <AlertaErroApuracao
                  erro={erro}
                  erroCode={erroCode}
                  onIrFaturamento={onIrFaturamento}
                  ano={ano}
                  mes={mes}
                />
              )}

              {view !== 'auditoria' && apurando && !resultado && (
                <div className="fis-card fis-empty">Apurando {MESES.find((m) => String(m.v) === String(mes))?.l}/{ano}…</div>
              )}

              {view !== 'auditoria' && resultado && (
                <>
                <div className="apu-preview">
                  <div className="fis-card">
                    {previewCab && (
                      <header className="apu-preview-head">
                        <div className="apu-preview-head__main">
                          <div className="apu-preview-head__titulo-row">
                            <h2 className="apu-preview-head__titulo">{previewCab.titulo}</h2>
                            <span
                              className={`apu-movimento apu-movimento--${previewCab.semMovimento ? 'nao' : 'sim'}`}
                              role="status"
                            >
                              <span className="apu-movimento__dot" aria-hidden />
                              {previewCab.movimentoLabel}
                            </span>
                          </div>
                          <p className="apu-preview-head__sub">{previewCab.subtitulo}</p>
                        </div>
                        <div className="apu-preview-head__meta">
                          {previewCab.entregas.length > 0 && (
                            <div className="apu-preview-head__entregas">
                              {previewCab.entregas.map((e) => (
                                <span key={e} className="apu-preview-chip apu-preview-chip--ok">
                                  {e}
                                </span>
                              ))}
                            </div>
                          )}
                          {previewCab.salvoEm && (
                            <time className="apu-preview-head__data" dateTime={resultado.salvoEm}>
                              Atualizada em {previewCab.salvoEm}
                            </time>
                          )}
                        </div>
                      </header>
                    )}

                    {previewCab?.avisosFaturamento?.length > 0 && (
                      <div className="apu-aviso-auditoria" role="note" aria-label="Aviso de auditoria">
                        <span className="apu-aviso-auditoria__icon" aria-hidden>⚠</span>
                        <div className="apu-aviso-auditoria__body">
                          <strong className="apu-aviso-auditoria__titulo">Conferir faturamento · não impede a apuração</strong>
                          {previewCab.avisosFaturamento.map((a, i) => (
                            <p key={i} className="apu-aviso-auditoria__linha">{a}</p>
                          ))}
                        </div>
                      </div>
                    )}

                    {previewCab?.alertas?.length > 0 && (
                      <p className="apu-preview-nota">
                        {previewCab.alertas.join(' ')}
                      </p>
                    )}

                    {resultado.validacoes?.erros?.length > 0 && (
                      <div className="fis-alert fis-alert--error apu-preview-erro">
                        {resultado.validacoes.erros.join(' ')}
                      </div>
                    )}

                    <section className="apu-notas-conf" aria-label="Notas do mês">
                      {notasConf.carregando && <p className="apu-notas-conf__vazio">Carregando notas do mês…</p>}
                      {notasConf.erro && <p className="apu-notas-conf__erro">{notasConf.erro}</p>}
                      {!notasConf.carregando && !notasConf.erro && (() => {
                        const valorNota = (n) => Number(n.valorReceita ?? n.valorServico) || 0;
                        const somar = (lista) => Math.round(lista.reduce((t, n) => t + valorNota(n), 0) * 100) / 100;
                        const somaEmit = somar(notasConf.notas);
                        const somaTom = somar(notasConf.tomadas);
                        const receita = Math.round((Number(resultado.receita?.mes) || 0) * 100) / 100;
                        const confere = Math.abs(somaEmit - receita) <= 0.01;
                        const secao = ({ titulo, notas, soma, papel, extra }) => (
                          <div className="apu-notas-conf__secao">
                            <header className="apu-notas-conf__head">
                              <strong>{titulo}</strong>
                              <span>{notas.length} nota(s)</span>
                              {extra}
                            </header>
                            {notas.length === 0 ? (
                              <p className="apu-notas-conf__vazio">Nenhuma nota neste mês.</p>
                            ) : (
                              <div className="apu-notas-conf__lista ui-scroll-y">
                                {notas.map((n) => {
                                  const nome = papel === 'prestador' ? n.prestadorNome : n.tomadorNome;
                                  const doc = documentoBr(papel === 'prestador' ? n.prestadorDoc : n.tomadorDoc);
                                  return (
                                    <div key={n.id} className="apu-notas-conf__linha">
                                      <span className="apu-notas-conf__num">Nº {n.numeroNfse || '—'}</span>
                                      <span className="apu-notas-conf__data">{dataBr(n.dataEmissao)}</span>
                                      <span className="apu-notas-conf__tomador">
                                        {nome || (papel === 'prestador' ? 'Prestador não informado' : 'Tomador não informado')}
                                        {doc ? <small>{doc}</small> : null}
                                      </span>
                                      <strong className="apu-notas-conf__valor">{formatMoeda(valorNota(n))}</strong>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                            <div className="apu-notas-conf__total">
                              <span>Total {titulo.toLowerCase()}</span>
                              <strong>{formatMoeda(soma)}</strong>
                            </div>
                          </div>
                        );
                        return (
                          <>
                            {secao({
                              titulo: 'Emitidas',
                              notas: notasConf.notas,
                              soma: somaEmit,
                              papel: 'tomador',
                              extra: (
                                <>
                                  {notasConf.canceladas ? <span>{notasConf.canceladas} cancelada(s) fora da receita</span> : null}
                                  <span className={confere ? 'apu-notas-conf__ok' : 'apu-notas-conf__diverge'}>
                                    {confere ? 'Confere com a receita do mês' : `Não confere com a receita do mês (${formatMoeda(receita)}) — clique em Recalcular`}
                                  </span>
                                </>
                              ),
                            })}
                            {secao({
                              titulo: 'Tomadas',
                              notas: notasConf.tomadas,
                              soma: somaTom,
                              papel: 'prestador',
                              extra: <span>Serviços contratados pela empresa · fora da receita</span>,
                            })}
                          </>
                        );
                      })()}
                    </section>

                    <div className="apu-kpis">
                      <div className="apu-kpi">
                        <span className="apu-kpi-label">Receita do mês</span>
                        <strong>{formatMoeda(resultado.receita?.mes)}</strong>
                        <small>{resultado.receita?.qtdNotasMes || 0} nota(s) ativa(s)</small>
                      </div>
                      <div className="apu-kpi">
                        <span className="apu-kpi-label">Receita trimestre</span>
                        <strong>{formatMoeda(resultado.receita?.trimestre?.total)}</strong>
                        <small>Presunção {pctLabel(resultado.presuncao?.pctIrpj)} serviços</small>
                      </div>
                      <div className="apu-kpi apu-kpi--destaque">
                        <span className="apu-kpi-label">Total devido no mês</span>
                        <strong>{formatMoeda(resultado.totalDevidoMes)}</strong>
                        <small>Inclui PIS, COFINS e ISS municipal</small>
                      </div>
                      {imp?.iss && (
                        <div className="apu-kpi apu-kpi--iss">
                          <span className="apu-kpi-label">ISS municipal ({pctLabel(imp.iss.aliquota)})</span>
                          <strong>{formatMoeda(imp.iss.valor)}</strong>
                          <small>{imp.iss.observacao}</small>
                          <div className="apu-iss-aliq">
                            <label className="apu-iss-aliq__label">
                              Alíquota ISS do município (%)
                            </label>
                            <div className="apu-iss-aliq__row">
                              <input
                                type="text"
                                inputMode="decimal"
                                className="apu-iss-aliq__input"
                                value={issAliqPct}
                                onChange={(e) => setIssAliqPct(e.target.value)}
                                placeholder="ex.: 5"
                              />
                              <button
                                type="button"
                                className="fis-btn fis-btn--sm fis-btn--primary"
                                disabled={salvandoIss}
                                onClick={salvarIssAliquota}
                              >
                                {salvandoIss ? 'Salvando…' : 'Salvar e recalcular'}
                              </button>
                            </div>
                            {!imp.iss.aliquotaCadastrada && (
                              <small className="apu-iss-aliq__hint">
                                Usando padrão. Cadastre a alíquota da prefeitura (ex.: São Paulo construção 5%).
                              </small>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="apu-trimestre-grid">
                      {resultado.receita?.trimestre?.meses?.map((m) => (
                        <div key={m.competencia} className="apu-trim-mes">
                          <span>{m.nome}</span>
                          <strong>{formatMoeda(m.receita)}</strong>
                        </div>
                      ))}
                    </div>
                  </div>

                  {imp && (
                    <div className="fis-card apu-impostos">
                      <h3 className="apu-sec-sub">Impostos apurados</h3>
                      <table className="apu-tabela">
                        <thead>
                          <tr>
                            <th>Imposto</th>
                            <th>Periodicidade</th>
                            <th>Alíquota / base</th>
                            <th>Valor</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>PIS</td>
                            <td>Mensal</td>
                            <td>{pctLabel(imp.pis.aliquota)}</td>
                            <td>{formatMoeda(imp.pis.valor)}</td>
                            <td>
                              <span className={imp.pis.devidoNoMes ? 'fis-tag fis-tag--warn' : 'fis-tag fis-tag--info'}>
                                {imp.pis.devidoNoMes ? 'Devido' : '—'}
                              </span>
                            </td>
                          </tr>
                          <tr>
                            <td>COFINS</td>
                            <td>Mensal</td>
                            <td>{pctLabel(imp.cofins.aliquota)}</td>
                            <td>{formatMoeda(imp.cofins.valor)}</td>
                            <td>
                              <span className={imp.cofins.devidoNoMes ? 'fis-tag fis-tag--warn' : 'fis-tag fis-tag--info'}>
                                {imp.cofins.devidoNoMes ? 'Devido' : '—'}
                              </span>
                            </td>
                          </tr>
                          <tr>
                            <td>IRPJ</td>
                            <td>Trimestral</td>
                            <td>
                              15%
                              {imp.irpj.adicional > 0 && ` + adic. ${formatMoeda(imp.irpj.adicional)}`}
                            </td>
                            <td>{formatMoeda(imp.irpj.valorTotal)}</td>
                            <td>
                              <span className={imp.irpj.devidoNoMes ? 'fis-tag fis-tag--warn' : 'fis-tag fis-tag--info'}>
                                {imp.irpj.devidoNoMes ? 'Devido agora' : 'No fechamento do trim.'}
                              </span>
                            </td>
                          </tr>
                          <tr>
                            <td>CSLL</td>
                            <td>Trimestral</td>
                            <td>9% sobre presunção</td>
                            <td>{formatMoeda(imp.csll.valor)}</td>
                            <td>
                              <span className={imp.csll.devidoNoMes ? 'fis-tag fis-tag--warn' : 'fis-tag fis-tag--info'}>
                                {imp.csll.devidoNoMes ? 'Devido agora' : 'No fechamento do trim.'}
                              </span>
                            </td>
                          </tr>
                          <tr className="apu-row-iss">
                            <td>ISS</td>
                            <td>Mensal</td>
                            <td>{pctLabel(imp.iss?.aliquota ?? 0.02)}</td>
                            <td>{formatMoeda(imp.iss?.valor ?? 0)}</td>
                            <td>
                              <span className={imp.iss?.devidoNoMes ? 'fis-tag fis-tag--warn' : 'fis-tag fis-tag--info'}>
                                {imp.iss?.isento ? 'Isento' : imp.iss?.devidoNoMes ? 'Devido (prefeitura)' : '—'}
                              </span>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* ── MIT — Encerrar apuração ── */}
                  <div className="apu-section-sep" />
                  <div className="apu-efd-wrapper">
                    <div className="fis-card apu-modulo-card">
                      <div className="apu-efd-header">
                        <div>
                          <h3 className="apu-sec-sub" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="apu-enviar-badge">ENVIAR</span>
                            Encerrar apuração
                            <span className="apu-mit-mes-pill">{resultado.mesNome}/{resultado.ano}</span>
                          </h3>
                          <p className="apu-hint" style={{ marginTop: 6 }}>
                            Transmitir o MIT ao e-CAC / Receita Federal.
                          </p>
                        </div>
                        <div className="apu-card-btns">
                          <button
                            type="button"
                            className="fis-btn"
                            disabled={gerandoMit || !resultado?.validacoes?.ok || cpfPendente}
                            onClick={handleGerarMit}
                          >
                            {gerandoMit ? 'Gerando…' : 'Gerar JSON MIT'}
                          </button>
                          <button
                            type="button"
                            className="fis-btn fis-btn--primary"
                            disabled={
                              transmitindo
                              || !resultado?.validacoes?.ok
                              || cpfPendente
                              || !!resultado?.transmitidoEm
                            }
                            onClick={() => setConfirmMit(true)}
                          >
                            {transmitindo
                              ? 'Enviando…'
                              : resultado?.transmitidoEm
                                ? 'MIT já transmitido'
                                : 'Transmitir MIT'}
                          </button>
                        </div>
                      </div>

                      <div className="apu-mit-responsavel-row">
                        <span className="fis-label">Responsável</span>
                        <strong>{nomeResponsavel || '—'}</strong>
                        {cpfPendente ? (
                          <>
                            <span className="apu-hint apu-hint--warn" style={{ marginLeft: 8 }}>
                              Falta o CPF completo do sócio. A Receita esconde parte do número no cadastro público.
                            </span>
                            <Link
                              href={hubUrl({ tab: 'config', empresa: empresaId, foco: 'qsa' })}
                              // O Hub lê a aba da URL só ao abrir: dentro dele, troca a aba direto.
                              onClick={() => onIrConfiguracao?.()}
                              className="fis-btn fis-btn--sm"
                              style={{ marginLeft: 'auto' }}
                            >
                              Informar CPF do sócio
                            </Link>
                          </>
                        ) : null}
                      </div>

                      <ReciboRow
                        doc={docMit}
                        tipo="mit"
                        loading={baixandoRecibo === 'mit'}
                        onBaixar={baixarReciboAuditoria}
                        semHint="Após transmitir, sincronize o recibo (e-CAC) para validar aqui."
                      />
                    </div>

                    {erroMit && (
                      <div className="fis-alert fis-alert--error apu-mit-alerta">{erroMit}</div>
                    )}

                    {mitPreview && (
                      <>
                        <div className="fis-card apu-modulo-card apu-efd-conferencia">
                          <div className="apu-efd-header">
                            <span className="apu-efd-conf-title">
                              Conferência
                              {mitMeta?.semMovimento ? (
                                <span className="apu-badge apu-badge--sm">Sem movimento</span>
                              ) : (
                                <span className="apu-badge apu-badge--sm apu-badge--mov">Com débitos</span>
                              )}
                            </span>
                            <button
                              type="button"
                              className="fis-btn fis-btn--sm"
                              onClick={() =>
                                downloadJson(
                                  mitMeta?.nomeArquivo || `apuracao-${resultado.competencia}.json`,
                                  mitPreview
                                )
                              }
                            >
                              Baixar JSON MIT
                            </button>
                          </div>
                          {debitosMitPreview && (
                            <ul className="apu-efd-valores">
                              {debitosMitPreview.map((d) => (
                                <li key={`${d.label}-${d.codigo}`}>
                                  <span className="fis-label">{d.label}</span>
                                  <strong>{formatMoeda(d.valor)}</strong>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <details className="fis-card apu-modulo-card apu-efd-preview-card">
                          <summary className="apu-efd-preview-toggle">
                            Preview do arquivo JSON
                          </summary>
                          <pre className="apu-efd-pre">{JSON.stringify(sanitizarJsonPreview(mitPreview), null, 2)}</pre>
                        </details>
                      </>
                    )}

                    {transmitResult && (
                      <div
                        className={`apu-transmit-painel${
                          transmitResult.dctfPendente ? ' apu-transmit-painel--pendente' : ''
                        }`}
                      >
                        <div className="apu-transmit-painel__head">
                          <strong>
                            {transmitResult.dctfPendente
                              ? 'MIT encerrado — DCTFWeb aguardando transmissão'
                              : 'MIT transmitido com sucesso'}
                          </strong>
                          <div className="apu-transmit-painel__badges">
                            {transmitResult.semMovimento && (
                              <span className="apu-badge apu-badge--sm">Sem movimento</span>
                            )}
                            {transmitResult.dctfAutomatica && (
                              <span className="apu-badge apu-badge--sm">DCTFWeb automática</span>
                            )}
                            {transmitResult.mock && (
                              <span className="apu-badge apu-badge--sm">Simulação Serpro</span>
                            )}
                          </div>
                        </div>
                        <ul className="apu-transmit-detalhes">
                          <li>
                            <span>Competência</span>
                            <strong>
                              {transmitResult.competencia?.slice(4, 6)}/
                              {transmitResult.competencia?.slice(0, 4)}
                            </strong>
                          </li>
                          {transmitResult.protocolo && (
                            <li>
                              <span>Protocolo MIT</span>
                              <strong>{transmitResult.protocolo}</strong>
                            </li>
                          )}
                          {transmitResult.transmitidoEm && (
                            <li>
                              <span>MIT encerrado em</span>
                              <strong>
                                {new Date(transmitResult.transmitidoEm).toLocaleString('pt-BR')}
                              </strong>
                            </li>
                          )}
                          {transmitResult.comprovante?.nome && (
                            <li>
                              <span>Comprovante MIT</span>
                              <strong>{transmitResult.comprovante.nome}</strong>
                              </li>
                            )}
                          </ul>
                          {transmitResult.dctfPendente ? (
                            <p className="apu-transmit-hint apu-transmit-hint--next">
                              <strong>Próximo passo:</strong> conclua o passo 2 abaixo —{' '}
                              <em>Transmitir DCTFWeb</em>.
                            </p>
                          ) : (
                            <p className="apu-transmit-hint">
                              Comprovante salvo automaticamente — confira na aba Auditoria.
                            </p>
                          )}
                        </div>
                      )}

                      {dctfAplica && (
                        <div className="apu-dctf-painel">
                          <h4 className="apu-sec-sub">Encerramento federal — após o MIT</h4>
                          <p className="apu-hint">
                            Com débitos no mês, o MIT só encerra a apuração. Você ainda precisa
                            transmitir a DCTFWeb e gerar a guia para pagar.
                          </p>

                          {erroDctf && (
                            <div className="fis-alert fis-alert--error apu-mit-alerta">{erroDctf}</div>
                          )}
                          {erroGuiaDctf && (
                            <div className="fis-alert fis-alert--error apu-mit-alerta">{erroGuiaDctf}</div>
                          )}
                          {guiaDctfOk && (
                            <div className="fis-alert fis-alert--ok apu-mit-alerta">{guiaDctfOk}</div>
                          )}

                          <ol className="pla-pipeline">
                            <li className={`pla-pipeline__step${mitTransmitido ? ' pla-pipeline__step--ok' : ''}`}>
                              <span className="pla-pipeline__num">1</span>
                              <div className="pla-pipeline__body">
                                <div className="pla-pipeline__head">
                                  <strong>Transmitir MIT</strong>
                                  <span className="pla-pipeline__desc">Encerra apuração no e-CAC</span>
                                </div>
                                <div className="pla-pipeline__actions">
                                  {mitTransmitido ? (
                                    <span className="pla-pipeline__status">Encerrado no e-CAC</span>
                                  ) : (
                                    <span className="pla-pipeline__status pla-pipeline__status--pending">
                                      Use «Transmitir MIT» acima
                                    </span>
                                  )}
                                </div>
                              </div>
                              {mitTransmitido && <span className="pla-pipeline__badge">Feito</span>}
                            </li>

                            <li
                              className={`pla-pipeline__step${
                                dctfTransmitido
                                  ? ' pla-pipeline__step--ok'
                                  : mitTransmitido
                                    ? ' pla-pipeline__step--ativo'
                                    : ''
                              }`}
                            >
                              <span className="pla-pipeline__num">2</span>
                              <div className="pla-pipeline__body">
                                <div className="pla-pipeline__head">
                                  <strong>Transmitir DCTFWeb</strong>
                                  <span className="pla-pipeline__desc">
                                    Declaração federal assinada e enviada ao Serpro
                                  </span>
                                </div>
                                <div className="pla-pipeline__actions">
                                  {dctfTransmitido ? (
                                    <>
                                      <span className="pla-pipeline__status">Transmissão concluída</span>
                                      {temRecibo && (
                                        <button
                                          type="button"
                                          className="fis-btn fis-btn--ghost fis-btn--sm"
                                          disabled={baixandoDctf === 'recibo'}
                                          onClick={() => handleBaixarDctf('recibo')}
                                        >
                                          {baixandoDctf === 'recibo' ? 'Baixando…' : 'Baixar recibo PDF'}
                                        </button>
                                      )}
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      className="fis-btn fis-btn--primary fis-btn--sm"
                                      disabled={
                                        !mitTransmitido
                                        || transmitindoDctf
                                        || dctfStatusLoading
                                      }
                                      onClick={() => setConfirmDctf(true)}
                                    >
                                      {transmitindoDctf ? 'Transmitindo…' : 'Transmitir DCTFWeb'}
                                    </button>
                                  )}
                                </div>
                              </div>
                              {dctfTransmitido && (
                                <span className="pla-pipeline__badge">Feito</span>
                              )}
                            </li>

                            <li
                              className={`pla-pipeline__step${
                                temGuia || guiaAcumulada
                                  ? ' pla-pipeline__step--ok'
                                  : dctfTransmitido
                                    ? ' pla-pipeline__step--ativo'
                                    : ''
                              }`}
                            >
                              <span className="pla-pipeline__num">3</span>
                              <div className="pla-pipeline__body">
                                <div className="pla-pipeline__head">
                                  <strong>Gerar guia DARF</strong>
                                  <span className="pla-pipeline__desc">
                                    Emite o boleto de pagamento dos débitos federais
                                  </span>
                                </div>
                                <div className="pla-pipeline__actions">
                                  {temGuia ? (
                                    <>
                                      <span className="pla-pipeline__status">Guia disponível</span>
                                      <button
                                        type="button"
                                        className="fis-btn fis-btn--ghost fis-btn--sm"
                                        disabled={baixandoDctf === 'guia'}
                                        onClick={() => handleBaixarDctf('guia')}
                                      >
                                        {baixandoDctf === 'guia' ? 'Baixando…' : 'Baixar guia novamente'}
                                      </button>
                                    </>
                                  ) : guiaAcumulada ? (
                                    <>
                                      <span className="pla-pipeline__status">
                                        {guiaAcumulada.texto}
                                      </span>
                                      {temComprovanteAcumulado ? (
                                        <button
                                          type="button"
                                          className="fis-btn fis-btn--ghost fis-btn--sm"
                                          disabled={baixandoDctf === 'acumulado'}
                                          onClick={() => handleBaixarDctf('acumulado')}
                                        >
                                          {baixandoDctf === 'acumulado' ? 'Baixando…' : 'Baixar comprovante'}
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          className="fis-btn fis-btn--ghost fis-btn--sm"
                                          disabled={gerandoGuiaDctf}
                                          onClick={handleGerarGuiaDctf}
                                        >
                                          {gerandoGuiaDctf ? 'Gerando…' : 'Gerar comprovante'}
                                        </button>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      {previaAcumulado && (
                                        <span className="pla-pipeline__status">
                                          {previaAcumulado.texto}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        className="fis-btn fis-btn--sm"
                                        disabled={
                                          !dctfTransmitido
                                          || gerandoGuiaDctf
                                          || dctfStatusLoading
                                        }
                                        onClick={handleGerarGuiaDctf}
                                      >
                                        {gerandoGuiaDctf
                                          ? (previaAcumulado ? 'Registrando…' : 'Gerando e baixando…')
                                          : previaAcumulado
                                            ? 'Registrar saldo acumulado'
                                            : 'Gerar e baixar guia DARF'}
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                              {temGuia && <span className="pla-pipeline__badge">Feito</span>}
                              {guiaAcumulada && (
                                <span className="pla-pipeline__badge pla-pipeline__badge--warn">Acumulado</span>
                              )}
                            </li>
                          </ol>
                          {dctfStatus?.mensagemSaldos && saldosDeOutrosMeses.length > 0 && (
                            <p className="apu-hint apu-hint--warn">{dctfStatus.mensagemSaldos}</p>
                          )}
                        </div>
                      )}
                    </div>

                  </div>

                  {/* ── EFD-Contribuições ── */}
                  <div className="apu-section-sep" />
                  <div className="apu-efd-wrapper">
                    <div className="fis-card apu-modulo-card">
                      <div className="apu-efd-header">
                        <h3 className="apu-sec-sub" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                          EFD-Contribuições
                          <span className="apu-mit-mes-pill">{resultado.mesNome}/{resultado.ano}</span>
                        </h3>
                        <button
                          type="button"
                          className="fis-btn fis-btn--primary"
                          disabled={gerandoEfd || !resultado?.validacoes?.ok}
                          onClick={handleGerarEfd}
                        >
                          {gerandoEfd ? 'Gerando…' : 'Gerar TXT EFD'}
                        </button>
                      </div>
                      {!efdResult && (
                        <p className="apu-hint" style={{ marginTop: 8 }}>
                          Clique em <strong>Gerar TXT EFD</strong> para montar o arquivo SPED da competência.
                        </p>
                      )}

                      <ReciboRow
                        doc={docEfd}
                        tipo="efd"
                        loading={baixandoRecibo === 'efd'}
                        onBaixar={baixarReciboAuditoria}
                        semHint="Envie o recibo de entrega do PVA na Auditoria para validar aqui."
                      />
                    </div>

                    {efdResult?.conferencia?.erros?.length > 0 && (
                      <div className="fis-alert fis-alert--error apu-efd-alerta">
                        {efdResult.conferencia.erros.join(' ')}
                      </div>
                    )}

                    {efdResult && (
                      <>
                        <div className="fis-card apu-modulo-card apu-efd-conferencia">
                          <div className="apu-efd-header">
                            <span className="apu-efd-conf-title">
                              Conferência
                              {efdResult.efd?.semMovimento ? (
                                <span className="apu-badge apu-badge--sm">Sem movimento</span>
                              ) : (
                                <span className="apu-badge apu-badge--sm apu-badge--mov">
                                  {efdResult.efd?.totais?.qtdNotas || 0} nota(s)
                                </span>
                              )}
                            </span>
                            {efdResult.efd?.conteudo && (
                              <button
                                type="button"
                                className="fis-btn fis-btn--sm"
                                onClick={() =>
                                  downloadTxt(efdResult.efd.nomeArquivo, efdResult.efd.conteudo)
                                }
                              >
                                Baixar TXT EFD
                              </button>
                            )}
                          </div>
                          <ul className="apu-efd-valores">
                            <li>
                              <span className="fis-label">PIS</span>
                              <strong>{formatMoeda(efdResult.apuracao?.pis)}</strong>
                            </li>
                            <li>
                              <span className="fis-label">COFINS</span>
                              <strong>{formatMoeda(efdResult.apuracao?.cofins)}</strong>
                            </li>
                            <li>
                              <span className="fis-label">Receita</span>
                              <strong>{formatMoeda(efdResult.apuracao?.receitaMes)}</strong>
                            </li>
                          </ul>
                          {efdResult.observacao && (
                            <p className="apu-hint apu-efd-obs">{efdResult.observacao}</p>
                          )}
                        </div>

                        {efdResult.efd?.conteudo && (
                          <details className="fis-card apu-modulo-card apu-efd-preview-card">
                            <summary className="apu-efd-preview-toggle">
                              Preview do arquivo TXT
                            </summary>
                            <pre className="apu-efd-pre">{efdResult.efd.conteudo}</pre>
                          </details>
                        )}
                      </>
                    )}
                  </div>

                  {/* ── ISS municipal ── */}
                  <div className="apu-section-sep" />
                  <div className="fis-card apu-modulo-card apu-iss-card">
                    <h3 className="apu-sec-sub" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      ISS municipal
                      <span className="apu-mit-mes-pill">{resultado.mesNome}/{resultado.ano}</span>
                    </h3>
                    <p className="apu-hint">
                      O ISS é recolhido na <strong>prefeitura do município do prestador</strong>
                      {municipioSel ? ` (${municipioSel})` : ''}, não no Serpro.
                    </p>

                    {imp?.iss && (
                      <div className="apu-iss-resumo">
                        <div className="apu-kpi apu-kpi--iss">
                          <span className="apu-kpi-label">ISS apurado no mês</span>
                          <strong>{formatMoeda(imp.iss.valor)}</strong>
                        </div>
                        <p className="apu-hint apu-iss-obs">{imp.iss.observacao}</p>
                        <span className={`fis-tag ${imp.iss.devidoNoMes ? 'fis-tag--warn' : 'fis-tag--ok'}`}>
                          {imp.iss.isento
                            ? 'Isento neste mês'
                            : imp.iss.devidoNoMes
                              ? 'Guia devida — acesse a prefeitura'
                              : 'Sem guia neste mês'}
                        </span>
                      </div>
                    )}

                    <div className="apu-iss-portal">
                      <h4 className="apu-sec-sub apu-sec-sub--sm">
                        {portalIss.generico
                          ? 'Link da prefeitura'
                          : `${portalIss.municipio}/${portalIss.uf} — ${portalIss.sistema}`}
                      </h4>
                      {portalIss.generico && !portalIss.municipio && (
                        <p className="apu-hint apu-hint--warn">
                          Cadastre município/IBGE da empresa para abrir o portal correto automaticamente.
                        </p>
                      )}
                      {portalIss.generico && portalIss.municipio && (
                        <p className="apu-hint">
                          Município ainda não mapeado no sistema — use a busca ou peça para incluir o link fixo.
                        </p>
                      )}
                      <div className="apu-iss-links" role="group" aria-label="Portais ISS">
                        {portalIss.links.map((link) => (
                          <a
                            key={link.url}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={link.hint || undefined}
                            className={`fis-btn fis-btn--sm${link.destaque ? ' fis-btn--primary' : ' fis-btn--ghost'}`}
                          >
                            {link.label} ↗
                          </a>
                        ))}
                      </div>
                    </div>

                    <ol className="pla-pipeline apu-iss-pipeline">
                      <li className="pla-pipeline__step pla-pipeline__step--ok">
                        <span className="pla-pipeline__num">1</span>
                        <div className="pla-pipeline__body">
                          <strong>Emitir / pagar guia</strong>
                          <span className="pla-pipeline__desc">
                            Acesse o portal acima, gere a guia do mês e pague no banco.
                          </span>
                        </div>
                      </li>
                      <li className="pla-pipeline__step pla-pipeline__step--ativo">
                        <span className="pla-pipeline__num">2</span>
                        <div className="pla-pipeline__body">
                          <strong>Enviar comprovante</strong>
                          <span className="pla-pipeline__desc">
                            PDF da guia paga (DAMSP, SIGISS, etc.) na auditoria do mês.
                          </span>
                        </div>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary apu-iss-pipeline__acao"
                          onClick={() => setView('auditoria')}
                        >
                          Ir para Auditoria
                        </button>
                      </li>
                    </ol>
                  </div>
                </>
              )}

              {view === 'auditoria' && (
                <>
                  {embedded && (
                    <FiscalToolbar className="sn-view-toolbar">
                      <span className="sn-view-toolbar__title">Auditoria</span>
                    </FiscalToolbar>
                  )}
                <ApuracaoAuditoriaCard
                  empresaId={empresaId}
                  ano={ano}
                  mes={mes}
                  refreshKey={auditoriaRefresh}
                  portalIss={portalIss}
                  toolbarHost={embedded ? audToolbarHost : null}
                  toolbarInHead={embedded}
                  onFechado={() => setRailRefresh((k) => k + 1)}
                  onCarteiraRefresh={handleCarteiraRefreshAuditoria}
                  onIrConfiguracao={onIrConfiguracao}
                />
                </>
              )}

              </div>
            </div>
            </>
          )}
        </section>

        <ConfirmarTransmissaoModal
          open={confirmMit}
          title="Transmitir MIT à Receita?"
          empresa={empresaSel?.razao_social || empresaSel?.nome_fantasia || 'Empresa'}
          competencia={`${MESES.find((m) => String(m.v) === String(mes))?.l || mes}/${ano}`}
          itens={(debitosMitPreview || []).map((d) => ({ label: d.label, codigo: d.codigo, valor: d.valor }))}
          total={resultado?.totalDevidoMes}
          obs="Estes são os débitos do MIT que serão enviados. Confira antes — a transmissão é definitiva."
          confirmLabel="Transmitir MIT"
          loading={transmitindo}
          onConfirm={() => { setConfirmMit(false); handleTransmitir(); }}
          onCancel={() => setConfirmMit(false)}
        />
        <ConfirmarTransmissaoModal
          open={confirmDctf}
          title="Transmitir DCTFWeb à Receita?"
          empresa={empresaSel?.razao_social || empresaSel?.nome_fantasia || 'Empresa'}
          competencia={`${MESES.find((m) => String(m.v) === String(mes))?.l || mes}/${ano}`}
          itens={(debitosMitPreview || []).map((d) => ({ label: d.label, codigo: d.codigo, valor: d.valor }))}
          total={resultado?.totalDevidoMes}
          obs="A DCTFWeb confessa os débitos do MIT desta competência. Confira antes — a transmissão é definitiva."
          confirmLabel="Transmitir DCTFWeb"
          loading={transmitindoDctf}
          onConfirm={() => { setConfirmDctf(false); handleTransmitirDctf(); }}
          onCancel={() => setConfirmDctf(false)}
        />
      </div>
  );

  if (embedded) {
    return <div className="lp-page lp-page--hub">{pageBody}</div>;
  }

  return (
    <FiscalModulePage wide title="Lucro Presumido">
      {pageBody}
      <SerproFeedback
        items={feedbacks}
        onDismiss={(id) => setFeedbacks((prev) => prev.filter((f) => f.id !== id))}
      />
    </FiscalModulePage>
  );
}
