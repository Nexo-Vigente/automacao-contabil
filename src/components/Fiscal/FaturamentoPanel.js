'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { nomeArquivoFaturamento } from '@/utils/nomeArquivoFiscal';
import FiscalModulePage from '@/components/Fiscal/FiscalModulePage';
import {
  FiscalToolbar,
  FiscalToolbarField,
  FiscalToolbarSelect,
} from '@/components/Fiscal/FiscalToolbar';
import FaturamentoHistorico from '@/components/Fiscal/FaturamentoHistorico';
import FaturamentoEmpresaRail from '@/components/Fiscal/FaturamentoEmpresaRail';
import FaturamentoAnalitico from '@/components/Fiscal/FaturamentoAnalitico';
import { agruparErrosImport } from '@/components/Fiscal/fatImportErros';
import { metaArquivoTexto, competenciasZeradasTexto } from '@/components/Fiscal/fatImportTxtMetas';
import { fatImportDiag, fatImportDiagAoMontar } from '@/components/Fiscal/fatImportDiag';
import {
  filtrarArquivosImportSeguros,
  filtrarArquivosImportSegurosAsync,
  conteudoXmlPareceSeguro,
  basenameSeguro,
  extrairChaveDoNomeArquivo,
  ehCancelamentoSatPeloNome,
  itemEntraNoConfirmImport,
} from '@/components/Fiscal/fatImportSeguranca';
import {
  FAT_IMPORT_MAX_MB_LABEL,
} from '@/components/Fiscal/fatImportPasta';
import {
  montarBlocosPasta,
  rotuloBloco,
  FAT_BLOCO_XML,
  FAT_PASTA_AUTO_SEGS,
  FAT_PASTA_AVISO_MUITOS,
  LS_FAT_PASTA_AUTO,
  competenciaFromPathArquivo,
  resolverAnoHintPasta,
  resolverMesHintPasta,
} from '@/components/Fiscal/fatImportBlocos';
import { useFiscalPage, formatCnpj } from '@/hooks/useFiscalPage';
import useReceitaConexao from '@/hooks/useReceitaConexao';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';
import FaturamentoLogsView from '@/components/Fiscal/FaturamentoLogsView';
import FaturamentoSiegView from '@/components/Fiscal/FaturamentoSiegView';
import FaturamentoApiNfseView from '@/components/Fiscal/FaturamentoApiNfseView';
import FaturamentoXmlView from '@/components/Fiscal/FaturamentoXmlView';
import FaturamentoRevisaoXml from '@/components/Fiscal/FaturamentoRevisaoXml';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripPillSelect, HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import { slugTenantSiegLote } from '@/lib/siegLoteSessao';
import { temSiegLoteAtivo } from '@/lib/siegLoteServidor';
import { temSiegUnitSessaoViva } from '@/lib/siegUnitSessao';
import '@/app/fiscal-modulos.css';
import '@/app/faturamento/faturamento.css';
import './FaturamentoHub.css';
import './FaturamentoEmbed.css';
import './FaturamentoSiegView.css';
import { linkWhatsapp } from '@/lib/plataforma';

const MESES = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

function hrefSuporteXmlNaoCompativel({ grupo, empresaNome, empresaCnpj }) {
  const arquivos = (grupo?.arquivos || []).slice(0, 5).join(', ') || 'não identificado';
  const diagnostico = (grupo?.motivos || []).slice(0, 2).join(' | ') || 'formato não reconhecido pelo importador';
  const texto = [
    'Olá! A plataforma não suporta este tipo de XML. Poderiam verificar para implementar o novo formato?',
    '',
    `Empresa: ${empresaNome || 'não identificada'}`,
    `CNPJ: ${empresaCnpj || 'não informado'}`,
    `Arquivo(s): ${arquivos}`,
    `Diagnóstico do importador: ${diagnostico}`,
    '',
    'Nenhuma nota desses arquivos foi importada.',
  ].join('\n');
  return linkWhatsapp(texto);
}

function hrefSuportePacoteCompactado({ pacote, empresaNome, empresaCnpj }) {
  const amostras = (pacote?.amostras || []).slice(0, 5).join(', ') || 'não identificado';
  const texto = [
    'Olá! A plataforma encontrou um pacote fiscal ZIP/GZIP que ainda não consegue abrir. Poderiam analisar para implementar esse formato?',
    '',
    `Empresa: ${empresaNome || 'não identificada'}`,
    `CNPJ: ${empresaCnpj || 'não informado'}`,
    `Pasta: ${pacote?.nomePasta || 'não identificada'}`,
    `Compactados detectados: ${pacote?.qtd || 0}`,
    `Amostras: ${amostras}`,
    '',
    'Nenhum conteúdo desse pacote foi importado.',
  ].join('\n');
  return linkWhatsapp(texto);
}

function IconUpload() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function IconFile() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  );
}

function IconWhatsApp() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3.5 20.5l1.4-4.2a8.5 8.5 0 1 1 15.6-4.7Z" />
      <path d="M8.4 7.8c.2-.4.4-.4.7-.4h.4c.2 0 .4.1.5.4l.8 1.8c.1.3.1.5-.1.7l-.7.8c-.2.2-.1.4 0 .6.7 1.2 1.7 2.1 3 2.7.2.1.4.1.6-.1l.9-1.1c.2-.2.4-.3.7-.2l1.8.9c.3.1.4.3.4.5 0 .3-.1 1.3-.7 1.8-.5.5-1.3.8-2.1.7-1-.1-2.8-.7-4.7-2.3-2.2-1.9-3.5-4.3-3.6-5.3 0-.6.2-1.1.5-1.5Z" />
    </svg>
  );
}

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function XmlImportDetails({ compact, label, children, defer = false }) {
  const [open, setOpen] = useState(false);
  if (!compact) return children;
  return (
    <details className="fat-xml-stage__details" onToggle={defer ? (event) => setOpen(event.currentTarget.open) : undefined}>
      <summary>{label}</summary>
      {(!defer || open) && <div className="fat-xml-stage__details-body">{children}</div>}
    </details>
  );
}

function XmlPreviewDocuments({ itens }) {
  const [pagina, setPagina] = useState(0);
  const porPagina = 20;
  const paginas = Math.ceil(itens.length / porPagina);
  const atual = Math.min(pagina, Math.max(0, paginas - 1));
  const inicio = atual * porPagina;

  if (!itens.length) return null;
  return (
    <section aria-label="Documentos da prévia" className="fat-xml-stage__records">
      <div className="fat-preview-comp-wrap ui-scroll-x">
        <table className="fis-table fis-table--compact">
          <thead><tr><th>Documento</th><th>Competência</th><th>Tipo</th><th>Situação na prévia</th><th>Valor</th></tr></thead>
          <tbody>
            {itens.slice(inicio, inicio + porPagina).map((item, i) => (
              <tr key={`${item.arquivo}-${item.chaveAcesso || item.numeroNfse || ''}-${inicio + i}`}>
                <td title={item.arquivo}>
                  {item.numeroNfse || basenameSeguro(item.arquivo) || '—'}
                </td>
                <td>{formatCompetencia(item.competencia)}</td>
                <td>{labelTipoNota(item)}</td>
                <td>{item.status === 'cancelada' ? 'Cancelada'
                  : item.status === 'fora_faturamento' || item.apenasContabil ? 'Fora do faturamento'
                    : item.status === 'aviso' ? 'Revisar' : 'Ativa'}</td>
                <td>{formatMoeda(/evento:\s*cancelamento/i.test(item.tipoLabel || '') ? 0 : item.valorServico)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {paginas > 1 && (
        <nav aria-label="Páginas dos documentos" className="fat-xml-stage__pagination">
          <button type="button" className="fis-btn fis-btn--ghost" disabled={atual === 0} onClick={() => setPagina(atual - 1)}>Anterior</button>
          <span aria-live="polite">{atual + 1} de {paginas}</span>
          <button type="button" className="fis-btn fis-btn--ghost" disabled={atual + 1 === paginas} onClick={() => setPagina(atual + 1)}>Próxima</button>
        </nav>
      )}
    </section>
  );
}

/**
 * Preview: 1 linha por chave (pasta com a mesma NF em 2 pastas não soma 2×).
 * Sem chave → mantém o item (não dá pra deduplicar).
 * @returns {{ itens: object[], repetidas: number }}
 */
function unicosPorChavePreview(itens) {
  const seen = new Set();
  const out = [];
  let repetidas = 0;
  for (const it of itens || []) {
    const ch = String(it?.chaveAcesso || '').trim().toUpperCase();
    if (ch) {
      if (seen.has(ch)) {
        repetidas += 1;
        continue;
      }
      seen.add(ch);
    }
    out.push(it);
  }
  return { itens: out, repetidas };
}


function formatCompetencia(comp) {
  if (!comp || comp.length !== 6) return '—';
  const ano = comp.slice(0, 4);
  const mes = Number(comp.slice(4, 6));
  return `${MESES[mes - 1] || mes}/${ano}`;
}

/** Competência AAAAMM a partir do path da pasta (mesmos padrões do backend / fatImportBlocos). */
function competenciaFromPathClient(arquivo, pathOpts = {}) {
  return competenciaFromPathArquivo(arquivo, pathOpts);
}

/**
 * Cancel sem competência herda da nota ok/duplicada da mesma chave no lote
 * (senão agruparPreview quebrava no localeCompare).
 */
function enriquecerCompetenciaCancelamentos(itens) {
  const lista = Array.isArray(itens) ? itens : [];
  const compPorChave = new Map();
  for (const it of lista) {
    const ch = String(it?.chaveAcesso || '').trim().toUpperCase();
    const comp = it?.competencia;
    if (!ch || !comp) continue;
    if (it.status === 'ok' || it.status === 'aviso' || it.status === 'fora_faturamento' || it.status === 'duplicada') {
      if (!compPorChave.has(ch)) compPorChave.set(ch, comp);
    }
  }
  return lista.map((it) => {
    if (it?.status !== 'cancelada' || it.competencia) return it;
    const ch = String(it.chaveAcesso || '').trim().toUpperCase();
    const comp = ch ? compPorChave.get(ch) : null;
    return comp ? { ...it, competencia: comp } : it;
  });
}

/** Item que precisa do XML no state do preview (só sem-data recuperável). */
function precisaXmlNoPreview(it) {
  // Cancelada NÃO guarda mais XML: File na sessão + _relerArquivo no confirm.
  // Guardar cancel no state com 100+ itens derrubava o Chrome em pastas grandes.
  return !!it.podeImportarComDataPasta || !!it.dataInferidaPasta;
}

/**
 * Anexa XML ao item do preview.
 * `leve`: não guarda xml/conteudo — só metadados; o File fica
 * na sessão/bloco e é relido no confirm (evita derrubar o React).
 */
function anexarXmlLocalAoPreview(itens, conteudoLocal, arquivoRotulo, { leve = false } = {}) {
  const lista = Array.isArray(itens) ? itens : (itens ? [itens] : []);
  return lista.filter(Boolean).map((it) => {
    const base = {
      ...it,
      arquivo: it.arquivo || arquivoRotulo,
      // Cancel NF-e às vezes só traz competência na nota aninhada.
      competencia: it.competencia || it.nota?.competencia || undefined,
    };
    if (leve && !['sp_txt', 'sp_csv', 'osasco_csv'].includes(base.formato) && !precisaXmlNoPreview(base)) {
      // Só metadados — nada de xml/nota aninhada no state do React.
      return {
        arquivo: base.arquivo,
        formato: base.formato,
        status: base.status,
        situacao: base.situacao,
        sentido: base.sentido,
        familia: base.familia,
        tipoLabel: base.tipoLabel,
        competencia: base.competencia,
        numeroNfse: base.numeroNfse,
        dataEmissao: base.dataEmissao,
        valorServico: base.valorServico,
        valorReceita: base.valorReceita,
        valorNaoReceita: base.valorNaoReceita,
        chaveAcesso: base.chaveAcesso,
        motivo: base.motivo,
        cupomPresente: base.cupomPresente,
        dataInferidaPasta: base.dataInferidaPasta,
        podeImportarComDataPasta: base.podeImportarComDataPasta,
        contraparteNome: base.contraparteNome,
        contraparteDoc: base.contraparteDoc,
        _relerArquivo: true,
      };
    }
    return {
      ...base,
      xml: base.xml || base.conteudo || conteudoLocal || undefined,
      conteudo: base.conteudo || base.xml || conteudoLocal || undefined,
    };
  });
}

function buildAnosOpcoes() {
  const atual = new Date().getFullYear();
  const anos = [];
  for (let y = atual; y >= atual - 5; y -= 1) anos.push(y);
  return anos;
}

/** Lê XML respeitando encoding do cabeçalho (SIGISS usa ISO-8859-1). */
async function readXmlFile(file) {
  const buf = await file.arrayBuffer();
  const head = new TextDecoder('utf-8').decode(buf.slice(0, 400));
  const encMatch = head.match(/encoding=['"]([^'"]+)['"]/i);
  const encRaw = encMatch ? encMatch[1].toLowerCase() : 'utf-8';
  const enc = encRaw.includes('8859') || encRaw === 'latin1' || encRaw === 'windows-1252'
    ? 'iso-8859-1'
    : 'utf-8';
  try {
    return new TextDecoder(enc).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

function ehComercio(it) {
  return it.familia === 'comercio'
    || it.formato === 'nfe'
    || it.formato === 'nfce'
    || it.formato === 'sat'
    || /com[eé]rcio|nfc?-?e|\bsat\b|cf-?e/i.test(String(it.tipoLabel || ''));
}

/** Grupo do accordion do preview: servico | comercio | tomadas | fora_fat */
function chavePreviewTipo(it) {
  if (it.status === 'fora_faturamento' || it.apenasContabil) return 'fora_fat';
  if (it.sentido === 'tomada') return 'tomadas';
  if (ehComercio(it)) return 'comercio';
  return 'servico';
}

function agruparPreview(itens) {
  const map = {};
  for (const it of itens.filter((i) => (
    i.status === 'ok'
    || i.status === 'cancelada'
    || i.status === 'aviso'
    || i.status === 'fora_faturamento'
  ))) {
    // Cancel/evento pode vir sem competência — não pode quebrar o sort (localeCompare).
    const c = it.competencia || '000000';
    if (!map[c]) {
      map[c] = {
        competencia: it.competencia || null,
        notas: [],
        qtdServico: 0,
        qtdComercio: 0,
        qtdTomadas: 0,
        qtdForaFat: 0,
        totalServico: 0,
        totalComercio: 0,
        totalTomadas: 0,
        totalForaFat: 0,
        canceladas: 0,
        totalCanceladas: 0,
      };
    }
    map[c].notas.push(it);
    const v = Number(it.valorReceita != null ? it.valorReceita : it.valorServico) || 0;
    const vDoc = Number(it.valorServico) || 0;
    if (it.status === 'cancelada') {
      map[c].canceladas += 1;
      map[c].totalCanceladas += Number(it.valorServico != null ? it.valorServico : it.valorReceita) || 0;
      continue;
    }
    if (it.status === 'fora_faturamento' || it.apenasContabil) {
      map[c].qtdForaFat += 1;
      map[c].totalForaFat += vDoc;
    } else if (it.sentido === 'tomada') {
      map[c].qtdTomadas += 1;
      map[c].totalTomadas += vDoc;
    } else if (ehComercio(it)) {
      map[c].qtdComercio += 1;
      map[c].totalComercio += v;
    } else {
      map[c].qtdServico += 1;
      map[c].totalServico += v;
    }
  }
  return Object.values(map).sort((a, b) => (
    String(a.competencia || '').localeCompare(String(b.competencia || ''))
  ));
}

function labelTipoNota(it) {
  if (it.status === 'fora_faturamento' || it.apenasContabil) {
    if (it.tipoLabel) return it.tipoLabel;
    return 'Fora do faturamento';
  }
  if (it.tipoLabel) return it.tipoLabel;
  if (it.formato === 'sat' || it.origem === 'sat') {
    return it.sentido === 'tomada' ? 'Comércio · SAT tomado' : 'Comércio · SAT (CF-e)';
  }
  if (it.formato === 'nfce' || it.origem === 'nfce') {
    return it.sentido === 'tomada' ? 'Comércio · NFC-e tomado' : 'Comércio · NFC-e';
  }
  if (it.formato === 'nfe' || it.origem === 'nfe') {
    return it.sentido === 'tomada' ? 'Comércio · NF-e tomado' : 'Comércio · NF-e';
  }
  if (it.familia === 'comercio') return it.sentido === 'tomada' ? 'Comércio tomado' : 'Comércio emitido';
  if (it.familia === 'servico') return it.sentido === 'tomada' ? 'Serviço tomado' : 'Serviço emitido';
  return 'XML não reconhecido';
}

/** Estilo da badge de tipo (emitida / tomada / comércio / erro genérico). */
function estiloBadgeTipo(it) {
  if (it.status === 'fora_faturamento' || it.apenasContabil) {
    return { borderColor: '#6b7280', color: '#4b5563', background: 'rgba(107,114,128,0.1)' };
  }
  if (it.sentido === 'tomada' || /tomad/i.test(String(it.tipoLabel || ''))) {
    return { borderColor: '#2563eb', color: '#2563eb', background: 'rgba(37,99,235,0.08)' };
  }
  if (it.familia === 'comercio' || /com[eé]rcio|venda|nfc?-?e|\bsat\b|cf-?e/i.test(String(it.tipoLabel || ''))) {
    return { borderColor: '#b45309', color: '#b45309', background: 'rgba(180,83,9,0.08)' };
  }
  if (it.sentido === 'emitida' || /emitid|presta/i.test(String(it.tipoLabel || ''))) {
    return { borderColor: '#15803d', color: '#15803d', background: 'rgba(21,128,61,0.08)' };
  }
  return { borderColor: 'var(--text-tertiary)', color: 'var(--text-secondary)' };
}


/** Memória real do browser (não “Minified React error” genérico). */
function ehErroMemoriaBrowser(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('out of memory')
    || msg.includes('allocation failed')
    || msg.includes('array buffer allocation')
    || msg.includes('exceeded memory')
    || /\bheap (limit|out)\b/.test(msg)
  );
}

export default function FaturamentoPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
  competenciaPreset = null,
  onCompetenciaPresetConsumido = null,
}) {
  const router = useRouter();
  const { empresas } = useFiscalPage();
  const { pronta: receitaPronta, loading: receitaLoading } = useReceitaConexao();
  const anosOpcoes = useMemo(() => buildAnosOpcoes(), []);
  const pgdasBloqueado = !receitaPronta || receitaLoading;
  const [empresaId, setEmpresaId] = useState(
    embedded && empresaIdFixo ? String(empresaIdFixo) : ''
  );
  // Período inicial: última competência COM nota (não o mês do calendário vazio).
  // Até resolver, não dispara carregar(). "Todos" continua no filtro Ano/Mês.
  const [ano, setAno] = useState(null);
  const [mes, setMes] = useState(null);
  const [periodoPronto, setPeriodoPronto] = useState(false);
  const periodoEmpresaRef = useRef(null);
  const [painel, setPainel] = useState(null);
  const [analitico, setAnalitico] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingAnalitico, setLoadingAnalitico] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importStep, setImportStep] = useState('upload');
  const [importando, setImportando] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [progressFileName, setProgressFileName] = useState('');
  const [previewItens, setPreviewItens] = useState([]);
  const [previewGrupoAberto, setPreviewGrupoAberto] = useState(null); // servico | comercio | tomadas
  const [previewSpMeta, setPreviewSpMeta] = useState(null);
  const [erro, setErro] = useState('');
  const [importErro, setImportErro] = useState('');
  const [importPacoteCompactado, setImportPacoteCompactado] = useState(null);
  /** Resultado parcial do confirm: { salvos, falhas, erros[] } — separado do importErro (falha total). */
  const [importResultado, setImportResultado] = useState(null);
  const [revisaoXml, setRevisaoXml] = useState(null);
  const [revisoesXml, setRevisoesXml] = useState([]);
  /** E4 'revisar' ou E6 'resultado' da revisão XML. */
  const [revisaoXmlModo, setRevisaoXmlModo] = useState('revisar');
  /** Arquivos que não foram enviados (não são XML / conteúdo inseguro) — aparecem em "Com erro". */
  const [errosLocaisXml, setErrosLocaisXml] = useState([]);
  const [faseAnaliseXml, setFaseAnaliseXml] = useState('');
  const [descartarRevisaoId, setDescartarRevisaoId] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualValor, setManualValor] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualTomador, setManualTomador] = useState('');
  const [manualCompetencia, setManualCompetencia] = useState('');
  const [salvandoManual, setSalvandoManual] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [relatorioPdfOpen, setRelatorioPdfOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  // chip "API SIEG": só habilita se o escritório cadastrou a chave.
  const [siegOpen, setSiegOpen] = useState(false);
  // aba Lote|Esta empresa no stripLeading (sincronizada com o body).
  const [siegAba, setSiegAba] = useState('lote');
  const [siegLoteVivo, setSiegLoteVivo] = useState(false);
  const [siegUnitVivo, setSiegUnitVivo] = useState(false);
  const [siegConfigurado, setSiegConfigurado] = useState(false);
  const [importandoApi, setImportandoApi] = useState(false);
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [apiCarregando, setApiCarregando] = useState(false);
  const [apiErro, setApiErro] = useState('');
  const [apiPreview, setApiPreview] = useState(null);
  const [apiSelecionadas, setApiSelecionadas] = useState(() => new Set());
  const [apiResultado, setApiResultado] = useState(null);
  const [apiMesEsp, setApiMesEsp] = useState(String(new Date().getMonth() === 0 ? 12 : new Date().getMonth()));
  const [apiAnoEsp, setApiAnoEsp] = useState(String(new Date().getFullYear()));
  const [apiEscopo, setApiEscopo] = useState('mes'); // 'mes' | 'ano'
  const [pgdasOpen, setPgdasOpen] = useState(false);
  const [pgdasAlcance, setPgdasAlcance] = useState('12');
  const [pgdasSyncing, setPgdasSyncing] = useState(false);
  const [pgdasResult, setPgdasResult] = useState(null);
  const [pgdasErro, setPgdasErro] = useState('');
  const fileRef = useRef(null);
  const folderRef = useRef(null);
  const importAbortRef = useRef(false);
  const importAbortCtrlRef = useRef(null);
  const [importFonte, setImportFonte] = useState('xml'); // xml | sp_txt
  const [confirmExcluirNotaId, setConfirmExcluirNotaId] = useState(null);
  const [excluindoNota, setExcluindoNota] = useState(false);
  /** Sessão de pasta em blocos — arquivos ficam na memória até terminar ou fechar. */
  const [pastaSessao, setPastaSessao] = useState(null);
  const [lendoPastaQtd, setLendoPastaQtd] = useState(0);
  /** true entre o Upload (onChange) e o card de progresso `lendo` pintar. */
  const [pastaAguardando, setPastaAguardando] = useState(false);
  const pastaRecebeuArquivosRef = useRef(false);
  /** Set de chaves já no banco — só estimativa na tela de confirmar pasta (não pula análise). */
  const pastaChavesRef = useRef(null);
  /** Files do bloco/lista em análise — reidratar XML no confirm (preview leve). */
  const arquivosAnaliseRef = useRef(null);
  /** Pasta: automático (timer) vs solicitar clique em cada passo. Preferência no localStorage. */
  const [pastaAuto, setPastaAuto] = useState(() => {
    try {
      if (typeof window === 'undefined') return false;
      const salvo = localStorage.getItem(LS_FAT_PASTA_AUTO);
      return salvo == null ? true : salvo === '1';
    } catch {
      return false;
    }
  });
  /** Automático completo também confirma/grava depois de 15s; o outro modo pausa para revisão. */
  const [pastaAutoCompleto, setPastaAutoCompleto] = useState(false);
  const [pastaAutoRestante, setPastaAutoRestante] = useState(null);
  /** Pasta grande: marcar “entendi” na tela Confirmar antes de começar. */
  const [pastaRiscoAck, setPastaRiscoAck] = useState(false);
  const pastaAutoHandlersRef = useRef({ iniciar: null, salvar: null, proximo: null });
  const [tribNota, setTribNota] = useState(null);
  const [tribMotivo, setTribMotivo] = useState('');
  const [tribSalvando, setTribSalvando] = useState(false);
  const [tribErro, setTribErro] = useState('');

  useEffect(() => {
    if (embedded && empresaIdFixo) setEmpresaId(String(empresaIdFixo));
  }, [embedded, empresaIdFixo]);

  /** O chip "API SIEG" só liga se o escritório cadastrou a chave. */
  useEffect(() => {
    let vivo = true;
    contabilService
      .getSiegStatus()
      .then((st) => { if (vivo) setSiegConfigurado(!!st?.configurado && !!st?.ativo && !st?.expirada); })
      .catch(() => { if (vivo) setSiegConfigurado(false); });
    return () => { vivo = false; };
  }, []);

  // badges "· em andamento" nos chips do strip (espelho do antigo FaturamentoSiegView).
  useEffect(() => {
    if (!siegOpen) {
      setSiegLoteVivo(false);
      setSiegUnitVivo(false);
      return undefined;
    }
    const slug = slugTenantSiegLote();
    const tick = () => {
      setSiegLoteVivo(temSiegLoteAtivo());
      setSiegUnitVivo(empresaId ? temSiegUnitSessaoViva(slug, empresaId) : false);
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, [siegOpen, siegAba, empresaId]);

  useEffect(() => {
    if (!competenciaPreset?.ano || !competenciaPreset?.mes) return;
    setAno(String(competenciaPreset.ano));
    setMes(String(competenciaPreset.mes));
    setPeriodoPronto(true);
    periodoEmpresaRef.current = empresaId ? String(empresaId) : null;
    if (competenciaPreset.abrirImport) {
      setImportFonte('sp_txt');
      setImportErro('');
      setManualOpen(false);
      setPreviewItens([]);
      setPreviewSpMeta(null);
      setImportStep('upload');
      setImportOpen(true);
    }
    onCompetenciaPresetConsumido?.();
  }, [competenciaPreset, onCompetenciaPresetConsumido, empresaId]);

  /** Ao trocar empresa: ir para o último mês que tem faturamento. */
  useEffect(() => {
    if (!empresaId) {
      setAno(null);
      setMes(null);
      setPeriodoPronto(false);
      periodoEmpresaRef.current = null;
      return undefined;
    }
    if (competenciaPreset?.ano && competenciaPreset?.mes) return undefined;

    let cancelled = false;
    setPeriodoPronto(false);
    (async () => {
      const agora = new Date();
      let nextAno = String(agora.getFullYear());
      let nextMes = String(agora.getMonth() + 1);
      try {
        const u = await contabilService.getFaturamentoUltimaCompetencia(empresaId);
        if (u?.ano && u?.mes) {
          nextAno = String(u.ano);
          nextMes = String(Number(u.mes));
        }
      } catch {
        /* fallback = mês corrente */
      }
      if (cancelled) return;
      setAno(nextAno);
      setMes(nextMes);
      periodoEmpresaRef.current = String(empresaId);
      setPeriodoPronto(true);
    })();
    return () => { cancelled = true; };
  }, [empresaId, competenciaPreset?.ano, competenciaPreset?.mes]);

  function abortarImportacao() {
    if (!importando && importStep !== 'analisando' && importStep !== 'salvando') return;
    importAbortRef.current = true;
    try {
      importAbortCtrlRef.current?.abort();
    } catch {
      /* ignore */
    }
    setProgressLabel('Cancelando importação…');
  }

  function novoAbortController() {
    importAbortRef.current = false;
    const ctrl = new AbortController();
    importAbortCtrlRef.current = ctrl;
    return ctrl;
  }

  function fecharImportModal() {
    if (importando || importStep === 'analisando' || importStep === 'salvando') {
      abortarImportacao();
      return;
    }
    setImportOpen(false);
    setRevisaoXml(null);
    setRevisaoXmlModo('revisar');
    setErrosLocaisXml([]);
    setImportStep('upload');
    setImportFonte('xml');
    setPreviewItens([]);
    setPreviewGrupoAberto(null);
    setPreviewSpMeta(null);
    setProgressPct(0);
    setProgressLabel('');
    setProgressFileName('');
    setImportErro('');
    setImportPacoteCompactado(null);
    setImportResultado(null);
    setManualOpen(false);
    setPastaSessao(null);
    setLendoPastaQtd(0);
    setPastaAguardando(false);
    setPastaAutoRestante(null);
    limparInputsImport();
  }

  function abrirImport(fonte = 'xml') {
    setLogsOpen(false);
    setSiegOpen(false);
    setApiModalOpen(false);
    setImportFonte(fonte);
    setImportErro('');
    setRevisaoXml(null);
    setRevisoesXml([]);
    setRevisaoXmlModo('revisar');
    setErrosLocaisXml([]);
    setImportPacoteCompactado(null);
    setImportResultado(null);
    setManualOpen(false);
    setImportStep('upload');
    setPreviewItens([]);
    setPreviewGrupoAberto(null);
    setPreviewSpMeta(null);
    setPastaSessao(null);
    setLendoPastaQtd(0);
    setPastaAguardando(false);
    setImportOpen(true);
  }

  const previewOk = previewItens.filter((i) => (
    i.status === 'ok' || i.status === 'aviso' || i.status === 'fora_faturamento'
  ));
  const previewSalvar = previewItens.filter((i) => itemEntraNoConfirmImport(i, previewItens));
  const previewCancOrfao = previewItens.filter((i) => (
    i.status === 'cancelada'
    && (i.xml || i.conteudo)
    && !itemEntraNoConfirmImport(i, previewItens)
  ));
  const previewDup = previewItens.filter((i) => i.status === 'duplicada');
  const previewErr = previewItens.filter((i) => i.status === 'erro');
  const previewErrosAgrupados = useMemo(
    () => agruparErrosImport(
      previewItens.filter((i) => i.status === 'duplicada' || i.status === 'erro')
    ),
    [previewItens]
  );
  const previewGrupoSemData = useMemo(
    () => previewErrosAgrupados.find((g) => g.key === 'sem_data') || null,
    [previewErrosAgrupados]
  );
  const previewGruposSuporte = useMemo(
    () => previewErrosAgrupados.filter((g) => g.suporte),
    [previewErrosAgrupados]
  );
  const previewGruposFora = useMemo(
    () => previewErrosAgrupados.filter((g) => g.key !== 'sem_data' && !g.suporte),
    [previewErrosAgrupados]
  );
  /** Auxiliares / fora da lista — sem duplicadas e sem NFS-e sem data (essas podem entrar). */
  const previewErrForaQtd = useMemo(
    () => previewGruposFora
      .filter((g) => g.key !== 'duplicada')
      .reduce((s, g) => s + (Number(g.qtd) || 0), 0),
    [previewGruposFora]
  );
  const previewGruposForaMotivos = useMemo(
    () => previewGruposFora.filter((g) => g.key !== 'duplicada'),
    [previewGruposFora]
  );
  const pastaPathOpts = useMemo(() => {
    const anoHint = pastaSessao?.anoHint
      || resolverAnoHintPasta({
        competenciasPath: pastaSessao?.competenciasPath,
        anoFiltro: ano,
        nomePasta: pastaSessao?.nomePasta,
      });
    const mesHint = pastaSessao?.mesHint || resolverMesHintPasta(pastaSessao?.nomePasta);
    return { anoHint, mesHint };
  }, [pastaSessao?.anoHint, pastaSessao?.mesHint, pastaSessao?.competenciasPath, pastaSessao?.nomePasta, ano]);

  const previewSemDataRecuperavel = useMemo(
    () => previewItens.filter((i) => {
      if (i.status !== 'erro') return false;
      if (!(i.xml || i.conteudo)) return false;
      if (i.podeImportarComDataPasta || i.dataInferidaPasta) return true;
      if (/sem data de emissão|XML sem data|data da pasta|pela pasta/i.test(String(i.motivo || ''))) {
        return !!(competenciaFromPathClient(i.arquivo, pastaPathOpts) || i.competencia);
      }
      return false;
    }),
    [previewItens, pastaPathOpts]
  );
  const previewGrupos = useMemo(
    () => {
      const base = previewItens.filter((i) => itemEntraNoConfirmImport(i, previewItens));
      return agruparPreview(unicosPorChavePreview(base).itens);
    },
    [previewItens]
  );
  const previewEmitidasAll = previewOk.filter((i) => i.sentido !== 'tomada' && i.status !== 'fora_faturamento' && !i.apenasContabil);
  const previewTomadasAll = previewOk.filter((i) => i.sentido === 'tomada');
  const previewForaFatAll = previewOk.filter((i) => i.status === 'fora_faturamento' || i.apenasContabil);
  const previewCanceladasAll = previewSalvar.filter((i) => i.status === 'cancelada');

  const dedupeEmit = unicosPorChavePreview(previewEmitidasAll);
  const dedupeTom = unicosPorChavePreview(previewTomadasAll);
  const dedupeFora = unicosPorChavePreview(previewForaFatAll);
  const dedupeCanc = unicosPorChavePreview(previewCanceladasAll);
  const previewRepetidasPasta = dedupeEmit.repetidas + dedupeTom.repetidas + dedupeFora.repetidas + dedupeCanc.repetidas;

  const previewEmitidas = dedupeEmit.itens;
  const previewTomadas = dedupeTom.itens;
  const previewForaFat = dedupeFora.itens;
  const previewServico = previewEmitidas.filter((i) => !ehComercio(i));
  const previewComercio = previewEmitidas.filter((i) => ehComercio(i));
  const previewCanceladas = dedupeCanc.itens;
  const previewTotalServico = previewServico.reduce((s, i) => s + (Number(i.valorReceita != null ? i.valorReceita : i.valorServico) || 0), 0);
  const previewTotalComercio = previewComercio.reduce((s, i) => s + (Number(i.valorReceita != null ? i.valorReceita : i.valorServico) || 0), 0);
  const previewTotal = previewTotalServico + previewTotalComercio;
  const previewTotalTomadas = previewTomadas.reduce((s, i) => s + (Number(i.valorServico) || 0), 0);
  const previewTotalForaFat = previewForaFat.reduce((s, i) => s + (Number(i.valorServico) || 0), 0);
  const previewTotalCanceladas = previewCanceladas.reduce(
    (s, i) => s + (Number(i.valorServico != null ? i.valorServico : i.valorReceita) || 0),
    0,
  );
  const previewAccordions = useMemo(() => {
    const salvar = unicosPorChavePreview(
      previewItens.filter((i) => itemEntraNoConfirmImport(i, previewItens))
    ).itens;
    const buckets = {
      servico: { key: 'servico', nome: 'Serviço', itens: [], total: 0, canceladas: 0, totalCanceladas: 0 },
      comercio: { key: 'comercio', nome: 'Comércio', itens: [], total: 0, canceladas: 0, totalCanceladas: 0 },
      tomadas: { key: 'tomadas', nome: 'Tomadas', itens: [], total: 0, canceladas: 0, totalCanceladas: 0 },
      fora_fat: { key: 'fora_fat', nome: 'Fora do faturamento', itens: [], total: 0, canceladas: 0, totalCanceladas: 0 },
    };
    for (const it of salvar) {
      const k = chavePreviewTipo(it);
      const b = buckets[k];
      b.itens.push(it);
      const vDoc = Number(it.valorServico != null ? it.valorServico : it.valorReceita) || 0;
      if (it.status === 'cancelada') {
        b.canceladas += 1;
        b.totalCanceladas += vDoc;
      } else if (k === 'fora_fat' || k === 'tomadas') {
        b.total += vDoc;
      } else {
        b.total += Number(it.valorReceita != null ? it.valorReceita : it.valorServico) || 0;
      }
    }
    return [buckets.servico, buckets.comercio, buckets.tomadas, buckets.fora_fat].filter((b) => b.itens.length > 0);
  }, [previewItens]);

  useEffect(() => {
    if (!previewAccordions.length) {
      setPreviewGrupoAberto(null);
      return;
    }
    setPreviewGrupoAberto((atual) => {
      if (atual && previewAccordions.some((g) => g.key === atual)) return atual;
      return previewAccordions[0].key;
    });
  }, [previewAccordions]);

  const previewSpArquivos = previewSpMeta || [];
  const previewSpUnico = previewSpArquivos.length === 1 ? previewSpArquivos[0] : null;
  const previewZerados = competenciasZeradasTexto(previewSpArquivos);
  const previewTomadasVazio = previewSpArquivos.length > 0 && previewSpArquivos.every((m) => m.recebidas && m.importacaoZerada && !m.temErros);
  const previewZerado = previewZerados.length > 0 && previewSalvar.length === 0;
  const podeConfirmarImport = previewSalvar.length > 0 || previewZerados.length > 0;
  /** Pasta: bloco sem nota nova (tudo já no banco / só erro) — pode pular pro próximo. */
  const pastaTemProximoBloco = !!(
    pastaSessao?.blocos?.length
    && pastaSessao.indice + 1 < pastaSessao.blocos.length
  );
  /** Há NFS-e sem data que ainda podem entrar com a data da pasta (ex.: tomadas). */
  const pastaHaSemDataRecuperavel = previewSemDataRecuperavel.length > 0;
  const pastaBlocoSemNadaNovo = !!(
    pastaSessao
    && importStep === 'preview'
    && !importResultado
    && !previewZerado
    && (previewItens.length > 0 || previewTomadasVazio)
    && previewSalvar.length === 0
    && !pastaHaSemDataRecuperavel
  );
  const pastaRiscoNivel = pastaSessao?.risco?.nivel || 'ok';
  const pastaRiscoPrecisaAck = pastaRiscoNivel === 'alto' || pastaRiscoNivel === 'critico';
  const pastaPodeIniciarAnalise = !pastaRiscoPrecisaAck || pastaRiscoAck;

  const carregar = useCallback(async ({ force = false, ano: anoOpt, mes: mesOpt } = {}) => {
    const anoUse = anoOpt != null ? String(anoOpt) : ano;
    const mesUse = mesOpt != null ? String(mesOpt) : mes;
    if (!empresaId || !periodoPronto || anoUse == null || mesUse == null) {
      setPainel(null);
      setAnalitico(null);
      return;
    }
    fatImportDiag('carregar:inicio', { empresaId, ano: anoUse, mes: mesUse, force: !!force });
    const cachedPainel = contabilService.getFaturamentoMesCache(empresaId, anoUse, mesUse);
    const cachedAnalitico = contabilService.getFaturamentoPainelAnaliticoCache(empresaId, anoUse, mesUse);
    const temCache = !!(cachedPainel || cachedAnalitico);
    if (cachedPainel) setPainel(cachedPainel);
    if (cachedAnalitico) setAnalitico(cachedAnalitico);
    if (!temCache) {
      setLoading(true);
      setLoadingAnalitico(true);
    }
    setErro('');
    try {
      const [p, a] = await Promise.all([
        contabilService.getFaturamentoMes(empresaId, anoUse, mesUse, {
          force,
          onRevalidate: (fresh) => setPainel(fresh),
        }),
        contabilService.getFaturamentoPainelAnalitico(empresaId, anoUse, mesUse, {
          force,
          onRevalidate: (fresh) => setAnalitico(fresh),
        }),
      ]);
      const nNotas = Array.isArray(p?.notas) ? p.notas.length : (p?.qtd ?? null);
      fatImportDiag('carregar:ok', {
        empresaId,
        ano: anoUse,
        mes: mesUse,
        notas: nNotas,
        temAnalitico: !!a,
      });
      setPainel(p);
      setAnalitico(a);
    } catch (e) {
      fatImportDiag('carregar:erro', { msg: e?.message || String(e) });
      if (!temCache) {
        setErro(e.message || 'Erro ao carregar faturamento.');
        setPainel(null);
        setAnalitico(null);
      }
    } finally {
      setLoading(false);
      setLoadingAnalitico(false);
    }
  }, [empresaId, ano, mes, periodoPronto]);

  /** Após import: pílulas Ano/Mês → competência gravada (a mais recente se vier mais de uma). */
  const irParaCompetenciaImportada = useCallback(async (comps) => {
    fatImportDiag('pos-import:irParaCompetencia', {
      comps: Array.isArray(comps) ? comps.slice(0, 8) : comps,
    });
    let norm = [...new Set(
      (Array.isArray(comps) ? comps : [comps])
        .map((c) => String(c || '').replace(/\D/g, '').slice(0, 6))
        .filter((c) => c.length === 6)
    )].sort();
    if (!norm.length && empresaId) {
      try {
        const u = await contabilService.getFaturamentoUltimaCompetencia(empresaId);
        const c = String(u?.competencia || '').replace(/\D/g, '').slice(0, 6);
        if (c.length === 6) norm = [c];
      } catch {
        /* segue reload no filtro atual */
      }
    }
    if (!norm.length) {
      fatImportDiag('pos-import:carregar-filtro-atual');
      void carregar({ force: true });
      return;
    }
    const alvo = norm[norm.length - 1];
    const a = alvo.slice(0, 4);
    const m = alvo.slice(4, 6);
    fatImportDiag('pos-import:setAnoMes+carregar', { ano: a, mes: m });
    setAno(a);
    setMes(m);
    void carregar({ force: true, ano: a, mes: m });
  }, [carregar, empresaId]);

  useEffect(() => {
    fatImportDiagAoMontar();
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  async function readImportFile(file) {
    const isTxt = /\.(txt|csv)$/i.test(file.name);
    if (isTxt) {
      const buf = await file.arrayBuffer();
      try {
        return new TextDecoder('iso-8859-1').decode(buf);
      } catch {
        return new TextDecoder('utf-8').decode(buf);
      }
    }
    return readXmlFile(file);
  }

  function limparInputsImport() {
    if (fileRef.current) fileRef.current.value = '';
    if (folderRef.current) folderRef.current.value = '';
  }

  function rotuloArquivoImport(file) {
    return (file.webkitRelativePath && String(file.webkitRelativePath).trim()) || file.name || '';
  }

  async function prepararSessaoPasta(files, nomePasta) {
    const filtrado = await filtrarArquivosImportSegurosAsync(files, {
      pasta: true,
      formato: importFonte,
      onProgress: ({ feitos, total, xml }) => {
        const pct = total > 0 ? Math.round((feitos / total) * 88) : 2;
        setProgressPct(Math.max(1, Math.min(88, pct)));
        setLendoPastaQtd(xml);
        setProgressLabel(
          `Lendo pasta… ${feitos.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')}`
          + (xml > 0 ? ` · ${xml.toLocaleString('pt-BR')} arquivos` : '')
        );
      },
    });
    const ignoradosXml = importFonte === 'xml' ? [
      ...(filtrado.ignorados || []),
      ...filtrado.rejeitados.map((r) => ({ nome: r.nome, motivo: r.motivo })),
      ...(filtrado.compactados?.amostrasTodas || []).map((nome) => ({ nome, motivo: 'Arquivo compactado ainda não é aceito. Descompacte e selecione a pasta.' })),
    ] : [];
    if (importFonte === 'xml' && filtrado.lista.length) {
      filtrado.rejeitados = [];
      filtrado.compactados = { qtd: 0 };
    }
    if ((filtrado.compactados?.qtd || 0) > 0) {
      setImportPacoteCompactado({
        qtd: filtrado.compactados.qtd,
        bytes: filtrado.compactados.bytes || 0,
        amostras: filtrado.compactados.amostras || [],
        nomePasta: nomePasta || 'pasta',
        xmlEncontrados: filtrado.lista.length,
      });
      setImportErro('');
      setImportStep('upload');
      limparInputsImport();
      return;
    }
    if (filtrado.rejeitados.length) {
      setImportErro(`Não foi possível preparar a pasta: ${filtrado.rejeitados.map((r) => `${r.nome}: ${r.motivo}`).slice(0, 5).join(' · ')}`);
      setImportStep('upload');
      limparInputsImport();
      return;
    }
    if (!filtrado.lista.length) {
      setImportErro(importFonte === 'sp_txt' ? 'Nenhum arquivo .txt ou .csv encontrado nessa pasta.' : 'Nenhum arquivo .xml encontrado nessa pasta.');
      setImportStep('upload');
      limparInputsImport();
      return;
    }

    setProgressPct(90);
    setProgressLabel('Conferindo o que já está no banco…');
    await new Promise((r) => setTimeout(r, 0));

    let jaNoBancoEstimado = 0;
    let semChaveNoNome = 0;
    let cruzamentoOk = false;
    pastaChavesRef.current = null;
    if (empresaId) {
      try {
        const data = await contabilService.listarChavesFaturamento(empresaId);
        const set = new Set(
          (data?.chaves || []).map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
        );
        pastaChavesRef.current = { empresaId: String(empresaId), set };
        cruzamentoOk = true;
        for (const file of filtrado.lista) {
          const rotulo = rotuloArquivoImport(file);
          // ADC… = cancelamento: chave no nome ≠ cupom; nunca contar como “já no banco”.
          if (ehCancelamentoSatPeloNome(rotulo) || ehCancelamentoSatPeloNome(file.name)) {
            continue;
          }
          const chave = extrairChaveDoNomeArquivo(rotulo) || extrairChaveDoNomeArquivo(file.name);
          if (!chave) {
            semChaveNoNome += 1;
          } else if (set.has(chave)) {
            jaNoBancoEstimado += 1;
          }
        }
      } catch {
        /* sem cruzamento — análise completa no preview */
      }
    }

    setProgressPct(96);
    setProgressLabel('Montando blocos…');
    await new Promise((r) => setTimeout(r, 0));
    const montagem = montarBlocosPasta(filtrado.lista, { formato: importFonte });
    const novosEstimados = Math.max(0, montagem.totalArquivos - jaNoBancoEstimado);
    setPastaRiscoAck(false);
    const anoHint = resolverAnoHintPasta({
      competenciasPath: montagem.competenciasPath || [],
      anoFiltro: ano,
      nomePasta: nomePasta || 'pasta',
    });
    const mesHint = resolverMesHintPasta(nomePasta);
    const subpastas = {};
    for (const file of filtrado.lista) {
      const partes = String(file.webkitRelativePath || '').split('/');
      const sub = partes.length > 2 ? partes[partes.length - 2] : '(raiz)';
      subpastas[sub] = (subpastas[sub] || 0) + 1;
    }
    setPastaSessao({
      nomePasta: nomePasta || 'pasta',
      ignorados: ignoradosXml,
      subpastas,
      anoHint,
      mesHint,
      // id gerado 1x por pasta — reenviado em confirm-import de
      // TODOS os blocos/lotes pra correlacionar no log como 1 única sessão.
      sessaoImportId: (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      blocos: montagem.blocos,
      indice: 0,
      grande: montagem.grande,
      totalArquivos: montagem.totalArquivos,
      mbLabel: montagem.mbLabel,
      motivoGrande: montagem.motivoGrande,
      risco: montagem.risco,
      multiMes: !!montagem.multiMes,
      qtdMeses: montagem.qtdMeses || 0,
      competenciasPath: montagem.competenciasPath || [],
      cruzamentoOk,
      jaNoBancoEstimado,
      novosEstimados,
      semChaveNoNome,
      salvosAcumulados: 0,
      falhasAcumuladas: 0,
    });
    setImportErro('');
    setImportResultado(null);
    setProgressPct(100);
    setImportStep('confirmar_pasta');
    limparInputsImport();
  }

  function abrirImportPasta() {
    if (importando || importStep === 'analisando' || importStep === 'salvando' || importStep === 'lendo' || pastaAguardando) {
      return;
    }
    setImportErro('');
    setImportPacoteCompactado(null);
    setPastaSessao(null);
    setLendoPastaQtd(0);
    setImportStep('upload');
    setProgressPct(0);
    setProgressLabel('');
    pastaRecebeuArquivosRef.current = false;
    // Clique só abre o seletor — sem carregando.
    setPastaAguardando(false);
    folderRef.current?.click();
  }

  async function onFolderInputChange(e) {
    const files = e.target.files;
    if (!files?.length) {
      // Cancelou o diálogo ou nada selecionado — botão segue normal.
      setPastaAguardando(false);
      return;
    }

    pastaRecebeuArquivosRef.current = true;

    // Upload do navegador → onChange: trava o botão com carregando (ainda na tela de upload).
    setPastaAguardando(true);
    setImportErro('');
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

    // Card de progresso de leitura — só então o carregando do botão encerra (botão some com o step).
    setImportStep('lendo');
    setProgressPct(1);
    setLendoPastaQtd(0);
    setProgressLabel(
      files.length > 500
        ? `Carregando arquivos para análise… (${files.length.toLocaleString('pt-BR')})`
        : `Carregando arquivos para análise… ${files.length.toLocaleString('pt-BR')} arquivo(s)`
    );
    const nome = files[0]?.webkitRelativePath?.split('/')?.[0] || 'pasta';
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    setPastaAguardando(false);

    try {
      await prepararSessaoPasta(files, nome);
    } catch (err) {
      setImportErro(err?.message || 'Falha ao ler a pasta.');
      setImportStep('upload');
      limparInputsImport();
    }
  }

  function cancelarSessaoPasta() {
    setPastaSessao(null);
    pastaChavesRef.current = null;
    setPastaRiscoAck(false);
    setImportStep('upload');
    setImportErro('');
    setImportResultado(null);
    setPastaAutoRestante(null);
    setPastaAguardando(false);
    limparInputsImport();
  }

  function iniciarBlocoPasta() {
    if (!pastaSessao?.blocos?.length) {
      cancelarSessaoPasta();
      return;
    }
    const nivel = pastaSessao.risco?.nivel || 'ok';
    if ((nivel === 'alto' || nivel === 'critico') && !pastaRiscoAck) {
      return;
    }
    if (importFonte === 'xml') {
      void analisarParaRevisaoXml(pastaSessao.blocos.flat(), pastaSessao.ignorados || []);
      return;
    }
    const files = pastaSessao.blocos[pastaSessao.indice] || [];
    handleXmlFiles(files, {
      pasta: true,
      blocoInfo: {
        atual: pastaSessao.indice + 1,
        total: pastaSessao.blocos.length,
      },
    });
  }

  function continuarProximoBloco() {
    if (!pastaSessao) return;
    const proximo = pastaSessao.indice + 1;
    if (proximo >= pastaSessao.blocos.length) {
      fecharImportModalAposConcluir();
      return;
    }
    setImportResultado(null);
    setImportErro('');
    setPreviewItens([]);
    setPreviewSpMeta(null);
    const nova = { ...pastaSessao, indice: proximo };
    setPastaSessao(nova);
    const files = nova.blocos[proximo] || [];
    handleXmlFiles(files, {
      pasta: true,
      blocoInfo: { atual: proximo + 1, total: nova.blocos.length },
    });
  }

  async function handleXmlFiles(files, { pasta = false, blocoInfo = null } = {}) {
    if (!empresaId || !files?.length) return;
    const arrFiles = Array.from(files);

    // Funil único: muitos XML soltos → mesma sessão em blocos da pasta (nunca >800 de uma vez).
    if (!blocoInfo && (arrFiles.length > 1 || importFonte === 'xml')) {
      setPastaAguardando(true);
      setImportErro('');
      setPastaSessao(null);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      setImportStep('lendo');
      setProgressPct(1);
      setLendoPastaQtd(0);
      setProgressLabel(
        `Preparando ${arrFiles.length.toLocaleString('pt-BR')} arquivos em blocos…`
      );
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      setPastaAguardando(false);
      try {
        await prepararSessaoPasta(arrFiles, `${importFonte === 'sp_txt' ? 'TXT-CSV' : 'XML'} (${arrFiles.length})`);
      } catch (err) {
        setImportErro(err?.message || 'Falha ao preparar os XML.');
        setImportStep('upload');
        limparInputsImport();
      }
      return;
    }

    const {
      veioDePasta,
      lista,
      rejeitados,
    } = filtrarArquivosImportSeguros(arrFiles, { pasta: pasta || !!blocoInfo, formato: importFonte });


    if (!lista.length) {
      const detalhe = rejeitados.slice(0, 3).map((r) => r.motivo).join(' ');
      setImportErro(
        veioDePasta || blocoInfo
          ? `Nenhum .xml encontrado nesse bloco.${detalhe ? ` ${detalhe}` : ''}`
          : `Nenhum arquivo válido para importar.${detalhe ? ` ${detalhe}` : ''}`
      );
      limparInputsImport();
      return;
    }

    arquivosAnaliseRef.current = lista;

    fatImportDiag('analise:inicio', {
      empresaId,
      qtd: lista.length,
      pasta: !!(pasta || pastaSessao),
      bloco: blocoInfo || null,
    });


    const ctrl = novoAbortController();
    setImportStep('analisando');
    setImportando(true);
    setImportErro('');
    setImportResultado(null);
    setPreviewItens([]);
    setPreviewSpMeta(null);
    const blocoTxt = blocoInfo && blocoInfo.total > 1
      ? `Bloco ${blocoInfo.atual}/${blocoInfo.total} · `
      : '';
    const previewLeve = true; // sempre: File fica na sessão; confirm relê (evita falta de memória)
    if (veioDePasta || blocoInfo) {
      setProgressPct(2);
      setProgressLabel(`${blocoTxt}${lista.length} XML — preparando análise…`);
      setProgressFileName('');
    }

    // Fora do try: o catch precisa enxergar (senão ReferenceError vira tela falsa).
    let resultados = rejeitados.map((r) => ({
      arquivo: r.nome,
      status: 'erro',
      motivo: r.motivo,
    }));
    try {
    // NUNCA pular arquivo por “chave no nome já no banco”.
    // Todo XML vai ao preview: venda duplicada o backend marca; cancelamento aplica.
    const spMeta = [];
    let cancelado = false;
    for (let i = 0; i < lista.length; i += 1) {
      if (importAbortRef.current || ctrl.signal.aborted) {
        cancelado = true;
        break;
      }
      const file = lista[i];
      const rotulo = rotuloArquivoImport(file);
      // Throttle UI: atualizar progresso a cada 10 arquivos (menos re-render).
      if (i === 0 || i === lista.length - 1 || i % 10 === 0) {
        setProgressPct(Math.round((i / lista.length) * 80));
        setProgressLabel(`${blocoTxt}Analisando… (${i + 1} de ${lista.length})`);
        setProgressFileName(rotulo);
      }

      try {
        const conteudo = await readImportFile(file);
        if (importAbortRef.current || ctrl.signal.aborted) {
          cancelado = true;
          break;
        }
        const isTxt = /\.(txt|csv)$/i.test(file.name || '');
        if (!isTxt) {
          const sniff = conteudoXmlPareceSeguro(conteudo, rotulo || file.name);
          if (!sniff.ok) {
            resultados.push({
              arquivo: rotulo || basenameSeguro(file.name) || file.name,
              status: 'erro',
              motivo: sniff.motivo,
              grupoErro: sniff.grupoErro,
            });
            continue;
          }
        }
        const pathOpts = {
          anoHint: pastaSessao?.anoHint
            || resolverAnoHintPasta({
              competenciasPath: pastaSessao?.competenciasPath,
              anoFiltro: ano,
              nomePasta: pastaSessao?.nomePasta,
            }),
          mesHint: pastaSessao?.mesHint || resolverMesHintPasta(pastaSessao?.nomePasta),
        };
        const competenciaPasta = competenciaFromPathClient(rotulo || file.name, pathOpts);
        const res = await contabilService.previewImportFaturamento(empresaId, conteudo, rotulo || file.name, {
          signal: ctrl.signal,
          competenciaPasta: competenciaPasta || undefined,
          anoHint: pathOpts.anoHint || undefined,
          mesHint: pathOpts.mesHint || undefined,
        });
        if (res.formato === 'sp_txt' || res.formato === 'sp_csv' || res.formato === 'osasco_csv') {
          spMeta.push(metaArquivoTexto(res, file, rotulo));
        }
        if (Array.isArray(res.itens)) {
          resultados.push(...anexarXmlLocalAoPreview(res.itens, conteudo, rotulo || file.name, { leve: previewLeve }));
        } else if (res.item) {
          resultados.push(...anexarXmlLocalAoPreview([res.item], conteudo, rotulo || file.name, { leve: previewLeve }));
        } else {
          resultados.push({ arquivo: rotulo || file.name, status: 'erro', motivo: 'Resposta inválida do servidor.' });
        }
      } catch (e) {
        if (e?.name === 'AbortError' || importAbortRef.current || ctrl.signal.aborted) {
          cancelado = true;
          break;
        }
        if (ehErroMemoriaBrowser(e)) {
          throw e;
        }
        resultados.push({ arquivo: rotulo || file.name, status: 'erro', motivo: e.message });
      }
    }

    if (cancelado) {
      setImportando(false);
      importAbortCtrlRef.current = null;
      limparInputsImport();
      if (resultados.length > 0) {
        setPreviewItens(enriquecerCompetenciaCancelamentos(resultados));
        setPreviewSpMeta([...spMeta]);
        setImportErro(
          `Importação cancelada. Exibindo o que já foi analisado (${resultados.length} item(ns)).`
        );
        setImportStep('preview');
      } else {
        setPreviewItens([]);
        setPreviewSpMeta(null);
        setProgressPct(0);
        setProgressLabel('');
        setProgressFileName('');
        setImportStep('upload');
      }
      return;
    }

    setProgressPct(92);
    setProgressLabel('Separando notas por competência (mês/ano)…');
    setProgressFileName('');
    await new Promise((r) => setTimeout(r, 0));
    setProgressPct(100);

    // Preview gigante sem sessão em blocos não deveria chegar aqui (funil acima).
    // Se ainda passar, redireciona em vez de tela de crash.
    if (resultados.length > 800 && !blocoInfo && !pastaSessao) {
      setImportando(false);
      importAbortCtrlRef.current = null;
      setPreviewItens([]);
      setImportErro(
        `Muitos arquivos (${resultados.length}). Use “Importar pasta” ou selecione de novo — o sistema parte em blocos.`
      );
      setImportStep('upload');
      limparInputsImport();
      return;
    }

    try {
      fatImportDiag('analise:fim-antes-setPreview', {
        itens: resultados.length,
        ok: resultados.filter((r) => r.status === 'ok' || r.status === 'aviso').length,
        cancel: resultados.filter((r) => r.status === 'cancelada').length,
        dup: resultados.filter((r) => r.status === 'duplicada').length,
        erro: resultados.filter((r) => r.status === 'erro').length,
      });
      // Cedê o event loop antes de jogar 100+ itens no React.
      await new Promise((r) => setTimeout(r, 0));
      const resultadosProntos = enriquecerCompetenciaCancelamentos(resultados);
      setPreviewItens(resultadosProntos);
      setPreviewSpMeta([...spMeta]);
      setImportStep('preview');
      fatImportDiag('analise:preview-na-tela', { itens: resultadosProntos.length });
      if (resultadosProntos.length > 60 && !pastaAutoCompleto) {
        setImportErro(
          `${resultadosProntos.length} arquivos analisados. Com muitos XML o automático pausa — clique em Confirmar e salvar.`
        );
      } else {
        setImportErro('');
      }
    } catch (e) {
      fatImportDiag('analise:setPreview-crash', { msg: e?.message || String(e) });
      throw e;
    }
    setImportando(false);
    importAbortCtrlRef.current = null;
    limparInputsImport();
    } catch (e) {
      fatImportDiag('analise:erro', { msg: e?.message || String(e), name: e?.name });
      const qtdCrash = pastaSessao?.totalArquivos || lista.length;
      setImportando(false);
      importAbortCtrlRef.current = null;
      // Só a tela “muitos XML” se for memória de verdade — senão mostra o erro real.
      if (ehErroMemoriaBrowser(e)) {
        setPreviewItens([]);
        setPreviewSpMeta(null);
        setPastaSessao(null);
        pastaChavesRef.current = null;
        arquivosAnaliseRef.current = null;
        setImportStep('upload');
        setImportErro(
          (e?.message || 'Memória do navegador esgotada')
          + (qtdCrash ? ` (~${Number(qtdCrash).toLocaleString('pt-BR')} XML).` : '.')
          + ' Prefira a pasta de um mês por vez.'
        );
      } else {
        setImportErro(e?.message || 'Erro ao analisar os arquivos.');
        setImportStep(resultados.length ? 'preview' : 'upload');
        if (resultados.length) setPreviewItens(enriquecerCompetenciaCancelamentos(resultados));
      }
      try {
        // eslint-disable-next-line no-console
        console.error('[faturamento import crash]', e);
      } catch {
        /* ignore */
      }
    }
  }

  async function analisarParaRevisaoXml(arquivos, ignorados = []) {
    const id = crypto.randomUUID();
    const ctrl = novoAbortController();
    setImportando(true);
    setImportStep('analisando');
    setImportErro('');
    setImportResultado(null);
    setRevisaoXml(null);
    setRevisaoXmlModo('revisar');
    setPreviewItens([]);
    setPreviewSpMeta(null);
    setProgressPct(0);
    setProgressFileName('');
    setFaseAnaliseXml('enviando');
    setProgressLabel(`Enviando · 0 de ${arquivos.length.toLocaleString('pt-BR')}`);
    const limite = 29 * 1024 * 1024;
    const encoder = new TextEncoder();
    // Arquivo que não parece XML não derruba a análise: fica fora do envio e aparece em "Com erro".
    const foraDoEnvio = ignorados.map((item) => ({ arquivo: item.nome, motivo: item.motivo }));
    let lote = [];
    let bytes = 0;
    let lidos = 0;
    let enviados = 0;
    const validos = [];
    async function enviar(fechar) {
      const res = await contabilService.revisaoImportacaoXml(
        empresaId, { acao: 'enviar', id, fechar, total: enviados + lote.length }, lote, ctrl.signal,
      );
      enviados += lote.length;
      lote = [];
      bytes = 0;
      return res;
    }
    try {
      for (const f of arquivos) {
        if (ctrl.signal.aborted) ctrl.signal.throwIfAborted();
        const arquivo = rotuloArquivoImport(f);
        const conteudo = await readImportFile(f);
        lidos += 1;
        const leitura = conteudoXmlPareceSeguro(conteudo, arquivo);
        const item = { arquivo, conteudo };
        const peso = encoder.encode(JSON.stringify(item)).length;
        if (!leitura.ok || peso > limite) {
          foraDoEnvio.push({ arquivo, motivo: leitura.ok ? 'Arquivo grande demais para o envio.' : leitura.motivo });
        } else {
          // Só envia o lote anterior quando chega um arquivo válido: o último envio nunca sai vazio.
          if (lote.length >= 40 || bytes + peso > limite) await enviar(false);
          lote.push(item);
          bytes += peso;
          validos.push(arquivo);
        }
        if (lidos % 10 === 0 || lidos === arquivos.length) {
          setProgressPct(Math.max(1, Math.round((lidos / arquivos.length) * 100)));
          setProgressLabel(`Enviando · ${lidos.toLocaleString('pt-BR')} de ${arquivos.length.toLocaleString('pt-BR')}`);
        }
      }
      if (!validos.length) throw new Error('Nenhum arquivo pôde ser enviado: nenhum deles é XML de nota fiscal.');
      setFaseAnaliseXml('servidor');
      setProgressPct(0);
      setProgressLabel('Lendo e classificando as notas no servidor…');
      const res = await enviar(true);
      if (!res.revisao) throw new Error('A análise não retornou uma revisão.');
      setErrosLocaisXml(foraDoEnvio);
      setRevisaoXml(res.revisao);
      setImportStep('preview');
    } catch (e) {
      contabilService.revisaoImportacaoXml(empresaId, { acao: 'cancelar_envio', id }).catch(() => {});
      setImportErro(e.name === 'AbortError' ? 'Análise cancelada. Nenhuma nota foi gravada.' : e.message);
      setImportStep(pastaSessao ? 'confirmar_pasta' : 'upload');
    } finally {
      setFaseAnaliseXml('');
      setImportando(false);
      importAbortCtrlRef.current = null;
      limparInputsImport();
    }
  }

  async function carregarRevisoesXml({ silencioso = false } = {}) {
    if (!silencioso) setImportErro('');
    try {
      const res = await contabilService.revisaoImportacaoXml(empresaId, { acao: 'listar' });
      setRevisoesXml(res.revisoes || []);
    } catch (e) {
      if (!silencioso) setImportErro(e.message);
    }
  }

  async function retomarRevisaoXml(id) {
    setImportErro('');
    setImportando(true);
    try {
      const res = await contabilService.revisaoImportacaoXml(empresaId, { acao: 'consultar', id });
      setErrosLocaisXml([]);
      setRevisaoXmlModo('revisar');
      setRevisaoXml(res.revisao);
      setImportStep('preview');
    } catch (e) {
      setImportErro(e.message);
    } finally { setImportando(false); }
  }

  async function confirmarDescartarRevisaoXml() {
    const id = descartarRevisaoId;
    setImportando(true);
    try {
      await contabilService.revisaoImportacaoXml(empresaId, { acao: 'descartar_revisao', id });
      notificarToast('Revisão descartada. Nada dela foi gravado.', 'sucesso');
      await carregarRevisoesXml({ silencioso: true });
      void carregar({ force: true });
    } catch (e) {
      notificarToast(e.message || 'Não foi possível descartar a revisão.', 'erro');
    } finally {
      setImportando(false);
      setDescartarRevisaoId(null);
    }
  }

  async function gravarSelecaoXml(selecao) {
    setImportErro('');
    setImportando(true);
    try {
      const res = await contabilService.revisaoImportacaoXml(empresaId, { acao: 'gravar', id: revisaoXml.id, ...selecao });
      setRevisaoXml(res.revisao);
      setRevisaoXmlModo('resultado');
      if (res.aviso) notificarToast(res.aviso, 'aviso');
      else notificarToast(`${(res.revisao?.recibo?.salvos || 0).toLocaleString('pt-BR')} nota(s) gravada(s).`, 'sucesso');
      void carregar({ force: true });
      return true;
    } catch (e) {
      setImportErro(e.message || 'A gravação não foi concluída.');
      return false;
    } finally { setImportando(false); }
  }

  // E1: revisões em aberto aparecem direto, sem botão escondido.
  useEffect(() => {
    if (!importOpen || importFonte !== 'xml' || importStep !== 'upload' || manualOpen || !empresaId) return;
    void carregarRevisoesXml({ silencioso: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importOpen, importFonte, importStep, manualOpen, empresaId]);

  function importarMaisXml() {
    setRevisaoXml(null);
    setRevisaoXmlModo('revisar');
    setErrosLocaisXml([]);
    setImportErro('');
    setPastaSessao(null);
    setImportStep('upload');
    void carregarRevisoesXml({ silencioso: true });
  }

  function incluirComDataDaPasta() {
    if (!previewSemDataRecuperavel.length) return;
    const ids = new Set(
      previewSemDataRecuperavel.map((i) => `${i.arquivo}|${i.chaveAcesso || ''}|${i.numeroNfse || ''}`)
    );
    setPreviewItens((prev) => prev.map((it) => {
      const id = `${it.arquivo}|${it.chaveAcesso || ''}|${it.numeroNfse || ''}`;
      if (it.status !== 'erro' || !ids.has(id)) return it;
      const comp = it.competencia || competenciaFromPathClient(it.arquivo, pastaPathOpts);
      const compFmt = comp
        ? `${String(comp).slice(0, 4)}/${String(comp).slice(4, 6)}`
        : null;
      if (!comp && !it.podeImportarComDataPasta) return it;
      return {
        ...it,
        status: 'aviso',
        competencia: comp || it.competencia,
        podeImportarComDataPasta: false,
        dataInferidaPasta: true,
        motivo:
          `Incluída com competência ${compFmt || 'da pasta'} (XML sem data). `
          + (it.sentido === 'tomada' ? 'Tomada (despesa) — não entra na receita.' : 'Emitida.'),
      };
    }));
    setImportErro('');
  }

  async function confirmarImportacao() {
    fatImportDiag('gravar:inicio', {
      empresaId,
      previewSalvar: previewSalvar.length,
      previewItens: previewItens.length,
      zerado: !!previewZerado,
    });

    const filesRef = arquivosAnaliseRef.current
      || (pastaSessao?.blocos?.[pastaSessao.indice] || null);
    const fileByRotulo = new Map();
    if (filesRef?.length) {
      for (const f of filesRef) {
        const rot = rotuloArquivoImport(f);
        if (rot) fileByRotulo.set(rot, f);
        if (f.name) fileByRotulo.set(f.name, f);
        const base = basenameSeguro(f.name || rot);
        if (base) fileByRotulo.set(base, f);
      }
    }

    // Preview leve de envelope guarda 1 card por nota, mas descarta o bloco XML
    // individual e pede releitura do arquivo original. Reenviar cada card faria
    // o backend abrir o mesmo envelope inteiro N vezes. Um arquivo relido deve
    // entrar uma única vez na fila; itens com XML próprio continuam individuais.
    const arquivosRelidos = new Set();
    const itensBrutos = previewSalvar.filter((item) => {
      if (!item?._relerArquivo || item.xml || item.conteudo) return true;
      const chaveArquivo = String(item.arquivo || '').replace(/\\/g, '/');
      if (!chaveArquivo || arquivosRelidos.has(chaveArquivo)) return false;
      arquivosRelidos.add(chaveArquivo);
      return true;
    });
    // NÃO carregar os 100+ XML na memória de uma vez — lê por lote de até 40.
    const MAX_ITENS_LOTE = 40;
    const filaMeta = [];
    for (const i of itensBrutos) {
      filaMeta.push(i);
    }
    // Cancels no fim (mesma regra do particionarItensConfirm).
    const notasMeta = [];
    const eventosMeta = [];
    for (const it of filaMeta) {
      const fmt = it.formato || '';
      if (fmt === 'evento_nfe' || fmt === 'evento_sat' || it.status === 'cancelada') {
        eventosMeta.push(it);
      } else {
        notasMeta.push(it);
      }
    }
    const filaOrdenada = [...notasMeta, ...eventosMeta];
    const lotesMeta = [];
    for (let i = 0; i < filaOrdenada.length; i += MAX_ITENS_LOTE) {
      lotesMeta.push(filaOrdenada.slice(i, i + MAX_ITENS_LOTE));
    }
    fatImportDiag('gravar:itens-prontos', {
      brutos: itensBrutos.length,
      lotes: lotesMeta.length,
      maxPorLote: MAX_ITENS_LOTE,
    });
    if (!lotesMeta.length && !previewZerados.length) {
      setImportErro('Nenhuma nota nova para salvar.');
      return;
    }

    const lerConteudoItem = async (i) => {
      let conteudo = i.xml || i.conteudo;
      if (!conteudo && i.arquivo) {
        const f = fileByRotulo.get(i.arquivo)
          || fileByRotulo.get(basenameSeguro(i.arquivo))
          || fileByRotulo.get(String(i.arquivo).replace(/\\/g, '/').split('/').pop());
        if (f) {
          try {
            conteudo = await readImportFile(f);
          } catch {
            conteudo = null;
          }
        }
      }
      if (!conteudo) return null;
      const competenciaPasta = i.competencia
        || competenciaFromPathClient(i.arquivo, pastaPathOpts)
        || undefined;
      return {
        formato: i.formato || 'xml',
        versaoLayout: i.versaoLayout,
        conteudo,
        arquivo: i.arquivo || undefined,
        competencia: i.competencia || competenciaPasta || undefined,
        competenciaPasta: competenciaPasta || undefined,
        dataInferidaPasta: !!(i.dataInferidaPasta || i.podeImportarComDataPasta),
      };
    };

    const corpusId = pastaSessao?.sessaoImportId || `xml-${Date.now()}`;
    const ctrl = novoAbortController();
    // Não troca para importStep='salvando' — evita desmontar o preview (pisca a tela).
    setImportando(true);
    setImportErro('');
    setImportResultado(null);
    setProgressPct(0);
    const blocoSalvarTxt = pastaSessao && pastaSessao.blocos.length > 1
      ? `Bloco ${pastaSessao.indice + 1}/${pastaSessao.blocos.length} · `
      : '';
    try {
      fatImportDiag('gravar:lotes', { qtdLotes: lotesMeta.length, itens: filaOrdenada.length });
      let salvos = 0;
      let retido = false;
      let falhas = 0;
      let lotesFalhos = 0;
      const errosDetalhe = [];
      let cancelado = false;
      const compsGravadas = [];
      for (let i = 0; i < lotesMeta.length; i += 1) {
        if (importAbortRef.current || ctrl.signal.aborted) {
          cancelado = true;
          break;
        }
        setProgressLabel(
          lotesMeta.length === 1
            ? `${blocoSalvarTxt}Gravando notas no banco…`
            : `${blocoSalvarTxt}Gravando… lote ${i + 1} de ${lotesMeta.length}`
        );
        setProgressPct(Math.round((i / lotesMeta.length) * 100));

        // Lê só este lote (libera memória entre lotes).
        const itens = [];
        for (const meta of lotesMeta[i]) {
          // eslint-disable-next-line no-await-in-loop
          const row = await lerConteudoItem(meta);
          if (row) {
            itens.push(row);
            if (row.competencia || row.competenciaPasta) {
              compsGravadas.push(row.competencia || row.competenciaPasta);
            }
          }
        }
        if (!itens.length) continue;

        const ultimoBloco = !pastaSessao || pastaSessao.indice + 1 >= pastaSessao.blocos.length;
        const payload = {
          itens,
          corpus: {
            id: corpusId,
            fechar: ultimoBloco && i === lotesMeta.length - 1,
          },
        };
        // correlaciona todos os blocos/lotes da mesma pasta numa
        // única sessão de log no backend — não afeta o import em si.
        if (pastaSessao?.sessaoImportId) {
          payload.logSessaoId = pastaSessao.sessaoImportId;
          payload.logRotulo = pastaSessao.nomePasta;
        }
        // Trailer já foi conferido no preview de cada arquivo, antes de deduplicar.
        // Nunca comparar o total de um envelope com um lote misto/parcial de notas.
        if (previewSpUnico && lotesMeta.length === 1) {
          payload.meta = {
            formato: previewSpUnico.formato,
            header: previewSpUnico.header,
            nomeArquivo: previewSpUnico.nomeArquivo,
          };
        } else if (previewSpUnico && i === lotesMeta.length - 1) {
          payload.meta = {
            formato: previewSpUnico.formato,
            header: previewSpUnico.header,
            nomeArquivo: previewSpUnico.nomeArquivo,
          };
        }
        try {
          const res = await contabilService.confirmarImportacaoFaturamento(empresaId, payload, {
            signal: ctrl.signal,
          });
          if (res?.acumulado) retido = true;
          salvos += Number(res?.salvos) || 0;
          falhas += Number(res?.falhas) || 0;
          fatImportDiag(`gravar:lote-${i + 1}-ok`, {
            de: lotesMeta.length,
            salvosLote: res?.salvos,
            falhasLote: res?.falhas,
            salvosAcum: salvos,
          });
          if (Array.isArray(res?.erros)) {
            for (const er of res.erros) {
              if (errosDetalhe.length < 8) {
                errosDetalhe.push(typeof er === 'string' ? er : (er?.erro || er?.motivo || String(er)));
              }
            }
          }
        } catch (e) {
          fatImportDiag(`gravar:lote-${i + 1}-erro`, { msg: e?.message || String(e) });
          if (e?.name === 'AbortError' || importAbortRef.current || ctrl.signal.aborted) {
            cancelado = true;
            break;
          }
          // Sessão morta (401/403) ou memória: insistir nos próximos é inútil.
          if (ehErroMemoriaBrowser(e) || /\b(401|403)\b|sess[aã]o expirad|n[aã]o autorizado/i.test(String(e?.message || ''))) {
            throw e;
          }
          const qtdLote = lotesMeta[i]?.length || 0;
          lotesFalhos += 1;
          falhas += qtdLote;
          try {
            await contabilService.confirmarImportacaoFaturamento(empresaId, { descartarCorpus: corpusId });
          } catch { /* o lote não foi gravado */ }
          if (errosDetalhe.length < 8) {
            const erroLote = e?.message || 'erro de rede';
            errosDetalhe.push(importFonte === 'xml'
              ? `Falha na etapa de gravação (parte ${i + 1} de ${lotesMeta.length}): ${erroLote}`
              : `Lote ${i + 1}/${lotesMeta.length} (${qtdLote} nota(s)) não foi gravado: ${erroLote}. Nada deste envio entrou no faturamento.`);
          }
          break;
        }
      }
      if (cancelado) {
        try {
          await contabilService.confirmarImportacaoFaturamento(empresaId, { descartarCorpus: corpusId });
        } catch { /* nada foi gravado */ }
      }
      let zeradosSalvos = 0;
      for (const meta of previewZerados) {
        if (cancelado || importAbortRef.current || ctrl.signal.aborted) { cancelado = true; break; }
        setProgressLabel(`Registrando competências sem movimento… ${zeradosSalvos + 1}/${previewZerados.length}`);
        try {
          await contabilService.confirmarImportacaoFaturamento(empresaId, { importacaoZerada: meta }, { signal: ctrl.signal });
          zeradosSalvos += 1;
          compsGravadas.push(meta.competencia);
        } catch (e) {
          if (e?.name === 'AbortError' || importAbortRef.current || ctrl.signal.aborted) { cancelado = true; break; }
          falhas += 1;
          if (errosDetalhe.length < 8) errosDetalhe.push(`${meta.arquivo}: ${e.message || 'Erro ao registrar competência zerada.'}`);
        }
      }
      setProgressPct(100);
      setProgressLabel(cancelado ? 'Cancelado.' : 'Concluído.');
      fatImportDiag('gravar:todos-lotes-fim', {
        salvos,
        falhas,
        lotesFalhos,
        cancelado,
      });
      if (!cancelado && retido && !salvos && !falhas) {
        notificarToast('Bloco recebido. A gravação acontece quando a pasta inteira fechar.', 'sucesso');
      } else if (!cancelado) {
        const resumo = `${salvos.toLocaleString('pt-BR')} nota(s) salva(s)`
          + (zeradosSalvos ? ` · ${zeradosSalvos} competência(s) zerada(s)` : '')
          + (falhas ? ` · ${falhas.toLocaleString('pt-BR')} falha(s); confira o resumo.` : '.');
        notificarToast(resumo, falhas && !salvos ? 'erro' : 'sucesso');
      }
      // Painel → competência do lote (não fica no mês que estava aberto antes).
      irParaCompetenciaImportada(compsGravadas.filter(Boolean));

      if (!retido && pastaChavesRef.current?.set && Array.isArray(previewSalvar)) {
        for (const it of previewSalvar) {
          const k = String(it.chaveAcesso || '').trim().toUpperCase();
          if (k) pastaChavesRef.current.set.add(k);
        }
      }

      const temProximoBloco = !!(
        pastaSessao
        && pastaSessao.blocos.length > 1
        && pastaSessao.indice + 1 < pastaSessao.blocos.length
      );
      if (pastaSessao) {
        setPastaSessao((prev) => (prev ? {
          ...prev,
          salvosAcumulados: (prev.salvosAcumulados || 0) + salvos,
          falhasAcumuladas: (prev.falhasAcumuladas || 0) + falhas,
        } : null));
      }

      if (cancelado) {
        if (salvos > 0 || falhas > 0) {
          setImportResultado({
            salvos,
            falhas: falhas || 0,
            cancelado: true,
            erros: [
              ...errosDetalhe,
              'Gravação cancelada pelo usuário. O que já tinha sido enviado permanece no faturamento.',
            ].slice(0, 8),
            temProximoBloco: false,
          });
        } else {
          setImportErro('Gravação cancelada. Nenhuma nota foi salva neste lote.');
        }
        setImportStep('preview');
      } else if (importFonte === 'xml' || falhas > 0 || temProximoBloco || (pastaSessao && pastaSessao.blocos.length > 1)) {
        fatImportDiag('gravar:resultado-parcial', { salvos, falhas, temProximoBloco });
        setImportResultado({
          salvos,
          falhas,
          lotesFalhos,
          zerado: zeradosSalvos > 0,
          aguardandoBlocos: retido && !salvos && !falhas && temProximoBloco,
          erros: errosDetalhe,
          temProximoBloco,
          pastaConcluida: !temProximoBloco && !!(pastaSessao && pastaSessao.blocos.length > 1),
        });
        setImportStep('preview');
      } else {
        fatImportDiag('gravar:antes-fechar-modal', { salvos });
        fecharImportModalAposConcluir();
        fatImportDiag('gravar:depois-fechar-modal', { salvos });
      }
    } catch (e) {
      fatImportDiag('gravar:erro-fatal', { msg: e?.message || String(e), name: e?.name });
      if (ehErroMemoriaBrowser(e)) {
        const q = pastaSessao?.totalArquivos || previewSalvar.length || 0;
        setPastaSessao(null);
        setPreviewItens([]);
        setImportStep('upload');
        setImportErro(
          (e.message || 'Memória do navegador esgotada')
          + (q ? ` (~${Number(q).toLocaleString('pt-BR')} XML).` : '.')
          + ' Prefira a pasta de um mês por vez.'
        );
      } else {
        setImportResultado(null);
        setImportErro(e.message || 'Erro ao salvar.');
        setImportStep('preview');
      }
    } finally {
      setImportando(false);
      importAbortCtrlRef.current = null;
      fatImportDiag('gravar:finally');
    }
  }

  /** Fecha de verdade (pós-sucesso); não passa pelo abort. */
  function fecharImportModalAposConcluir() {
    fatImportDiag('fechar-modal:inicio');
    setImportando(false);
    importAbortRef.current = false;
    importAbortCtrlRef.current = null;
    setImportOpen(false);
    setRevisaoXml(null);
    setRevisaoXmlModo('revisar');
    setErrosLocaisXml([]);
    setImportStep('upload');
    setImportFonte('xml');
    setPreviewItens([]);
    setPreviewGrupoAberto(null);
    setPreviewSpMeta(null);
    setProgressPct(0);
    setProgressLabel('');
    setProgressFileName('');
    setImportErro('');
    setImportResultado(null);
    setManualOpen(false);
    setPastaSessao(null);
    setLendoPastaQtd(0);
    setPastaAutoRestante(null);
    setPastaAguardando(false);
    limparInputsImport();
    fatImportDiag('fechar-modal:fim');
  }

  function alterarPastaAuto(ligado) {
    setPastaAuto(!!ligado);
    if (ligado) setPastaAutoCompleto(false);
    setPastaAutoRestante(null);
    try {
      localStorage.setItem(LS_FAT_PASTA_AUTO, ligado ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  function alterarPastaAutoCompleto(ligado) {
    setPastaAutoCompleto(!!ligado);
    if (ligado) {
      setPastaAuto(false);
      try {
        localStorage.setItem(LS_FAT_PASTA_AUTO, '0');
      } catch {
        /* ignore */
      }
    }
    setPastaAutoRestante(null);
  }

  pastaAutoHandlersRef.current = {
    iniciar: iniciarBlocoPasta,
    salvar: confirmarImportacao,
    proximo: continuarProximoBloco,
  };

  /** Só pasta: contagem → analisar / salvar / próximo bloco (se Automático ligado). */
  useEffect(() => {
    const automaticoAtivo = pastaAuto || pastaAutoCompleto;
    if (!automaticoAtivo || !pastaSessao || importando || manualOpen || importFonte === 'xml') {
      setPastaAutoRestante(null);
      return undefined;
    }

    // Pausa (Automático continua ligado): espera “Importar com data da pasta” + salvar.
    const pausaSemData = importStep === 'preview'
      && !importResultado
      && previewSemDataRecuperavel.length > 0;

    // Pausa: pasta grande — marcar risco na tela Confirmar antes de começar.
    const pausaRiscoConfirm = importStep === 'confirmar_pasta'
      && pastaRiscoPrecisaAck
      && !pastaRiscoAck;

    // Pausa: já tentou salvar e só falhou — não ficar reenviando no automático.
    const pausaAposFalha = importStep === 'preview'
      && !!importResultado
      && (importResultado.falhas > 0);

    // No modo com revisão, todo preview espera a confirmação manual.
    const pausaParaRevisao = pastaAuto
      && importStep === 'preview'
      && !importResultado;

    // Proteção legada do modo com revisão. O automático completo pode gravar porque
    // confirmarImportacao envia os XML em lotes pequenos (MAX_ITENS_LOTE).
    const pausaMuitosItens = importStep === 'preview'
      && !importResultado
      && previewItens.length > 60
      && !pastaAutoCompleto;

    let tipo = null;
    if (pausaSemData || pausaRiscoConfirm || pausaAposFalha || pausaParaRevisao || pausaMuitosItens) {
      tipo = null;
    } else if (importStep === 'confirmar_pasta') {
      tipo = 'iniciar';
    } else if (importStep === 'preview' && !importResultado && podeConfirmarImport) {
      tipo = 'salvar';
    } else if (
      importStep === 'preview'
      && !importResultado
      && pastaBlocoSemNadaNovo
      && pastaTemProximoBloco
    ) {
      // Reimport: bloco só com duplicadas → pula pro que ainda falta
      tipo = 'proximo';
    } else if (importStep === 'preview' && importResultado?.temProximoBloco) {
      tipo = 'proximo';
    }

    if (!tipo) {
      setPastaAutoRestante(null);
      return undefined;
    }

    let left = FAT_PASTA_AUTO_SEGS;
    let disparou = false;
    setPastaAutoRestante(left);
    const id = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(id);
        setPastaAutoRestante(null);
        if (disparou) return;
        disparou = true;
        const fn = pastaAutoHandlersRef.current[tipo];
        try {
          fn?.();
        } catch {
          /* ignore */
        }
      } else {
        setPastaAutoRestante(left);
      }
    }, 1000);

    return () => {
      clearInterval(id);
    };
  }, [
    pastaAuto,
    pastaAutoCompleto,
    importFonte,
    pastaSessao,
    importStep,
    importResultado,
    podeConfirmarImport,
    pastaBlocoSemNadaNovo,
    pastaTemProximoBloco,
    previewSemDataRecuperavel.length,
    previewItens.length,
    pastaRiscoPrecisaAck,
    pastaRiscoAck,
    importando,
    manualOpen,
  ]);

  async function salvarManual(e) {
    e.preventDefault();
    if (!empresaId) return;
    setSalvandoManual(true);
    setImportErro('');
    try {
      await contabilService.lancamentoManualFaturamento(empresaId, {
        valorServico: manualValor,
        descricaoServico: manualDesc,
        tomadorNome: manualTomador,
        competencia: manualCompetencia.replace(/\D/g, '').slice(0, 6),
      });
      setManualValor('');
      setManualDesc('');
      setManualTomador('');
      setManualCompetencia('');
      fecharImportModalAposConcluir();
      await carregar();
    } catch (err) {
      setImportErro(err.message || 'Erro ao salvar lançamento.');
    } finally {
      setSalvandoManual(false);
    }
  }

  function solicitarExcluirNota(id) {
    if (!empresaId) return;
    setConfirmExcluirNotaId(id);
  }

  async function confirmarExcluirNota() {
    if (!empresaId || !confirmExcluirNotaId) return;
    setExcluindoNota(true);
    try {
      await contabilService.excluirNotaFaturamento(empresaId, confirmExcluirNotaId);
      setConfirmExcluirNotaId(null);
      await carregar();
    } catch (e) {
      setErro(e.message || 'Erro ao excluir.');
    } finally {
      setExcluindoNota(false);
    }
  }

  const MOTIVO_PADRAO_NAO_TRIBUTA =
    'Crédito bancário (Pix/OFX) — lançado na contabilidade, mas não é receita de serviço '
    + 'tributável (sem NFS-e). Fora da base fiscal por classificação do contador.';

  function solicitarToggleTributacao(nota) {
    if (!empresaId || !nota) return;
    setTribErro('');
    if (nota.apenasContabil) {
      // Já está fora da base: voltar a tributar não precisa de motivo → aplica direto.
      aplicarTributacao(nota, false, null);
      return;
    }
    // Marcar "não tributar": abre modal p/ registrar o motivo (auditoria).
    setTribMotivo(nota.motivoFiscal || MOTIVO_PADRAO_NAO_TRIBUTA);
    setTribNota(nota);
  }

  async function aplicarTributacao(nota, apenasContabil, motivo) {
    setTribSalvando(true);
    setTribErro('');
    try {
      await contabilService.marcarTributacaoNota(empresaId, nota.id, { apenasContabil, motivo });
      setTribNota(null);
      await carregar({ force: true });
    } catch (e) {
      setTribErro(e.message || 'Erro ao atualizar tributação.');
    } finally {
      setTribSalvando(false);
    }
  }

  async function confirmarNaoTributar() {
    if (!tribNota) return;
    await aplicarTributacao(tribNota, true, (tribMotivo || '').trim() || MOTIVO_PADRAO_NAO_TRIBUTA);
  }

  function fecharPgdasModal() {
    if (pgdasSyncing) return;
    setPgdasOpen(false);
    setPgdasResult(null);
    setPgdasErro('');
  }

  async function executarSyncPgdas() {
    if (!empresaId || pgdasSyncing || !receitaPronta) return;
    setPgdasSyncing(true);
    setPgdasErro('');
    setPgdasResult(null);
    try {
      const res = await contabilService.syncFaturamentoPgdas(empresaId, pgdasAlcance);
      setPgdasResult(res);
      await carregar();
    } catch (e) {
      setPgdasErro(e.message || 'Erro ao importar faturamento PGDAS-D.');
    } finally {
      setPgdasSyncing(false);
    }
  }

  function abrirModalPgdas() {
    if (!empresaId || pgdasBloqueado) return;
    setPgdasAlcance('12');
    setPgdasResult(null);
    setPgdasErro('');
    setPgdasOpen(true);
  }

  async function gerarRelatorioPdf() {
    if (!empresaId || gerandoPdf) return;
    setGerandoPdf(true);
    setErro('');
    setRelatorioPdfOpen(false);
    try {
      const { blob, nomeArquivo } = await contabilService.gerarFaturamentoRelatorioPdf(
        empresaId,
        ano,
        mes,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nomeArquivo || nomeArquivoFaturamento(empresaSel || empresaNome, ano, mes);
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e.message || 'Erro ao gerar relatório PDF.');
    } finally {
      setGerandoPdf(false);
    }
  }

  function abrirModalRelatorioPdf() {
    if (!empresaId || gerandoPdf) return;
    setRelatorioPdfOpen(true);
  }

  // Abre a view embutida SEM buscar nada — o contador escolhe o período primeiro.
  function importarApi() {
    if (!empresaId) return;
    setLogsOpen(false);
    setSiegOpen(false);
    if (importOpen) fecharImportModal();
    setApiModalOpen(true);
    setApiPreview(null);
    setApiResultado(null);
    setApiErro('');
    setApiSelecionadas(new Set());
    setApiEscopo('mes');
    setApiMesEsp(String(new Date().getMonth() === 0 ? 12 : new Date().getMonth()));
    setApiAnoEsp(String(new Date().getFullYear()));
  }

  function fecharApiModal() {
    setApiModalOpen(false);
    setApiPreview(null);
    setApiResultado(null);
    setApiErro('');
  }

  // Consulta o ADN e mostra SÓ o período pedido (mês ou ano). Nada é importado ainda.
  async function buscarApiPeriodo() {
    if (!empresaId || apiCarregando) return;
    const yyyy = String(apiAnoEsp).replace(/\D/g, '').slice(0, 4);
    if (yyyy.length !== 4) { setApiErro('Ano inválido (AAAA).'); return; }
    const mm = String(apiMesEsp).padStart(2, '0');
    setApiErro('');
    setApiCarregando(true);
    setApiResultado(null);
    const anoNumPedido = Number(yyyy);
    const hoje = new Date();
    const ultimoMesPedido = anoNumPedido < hoje.getFullYear() ? 12 : (hoje.getMonth() + 1);
    const compsPedidas = apiEscopo === 'ano'
      ? Array.from({ length: ultimoMesPedido }, (_, i) => `${yyyy}${String(i + 1).padStart(2, '0')}`)
      : [`${yyyy}${mm}`];
    try {
      const p = await contabilService.previewFaturamentoApi(empresaId, compsPedidas);
      // Filtra o que o ADN trouxe SÓ para o período pedido.
      const todas = p.competencias || [];
      const doPeriodo = apiEscopo === 'ano'
        ? todas.filter((c) => String(c.competencia).slice(0, 4) === yyyy)
        : todas.filter((c) => String(c.competencia) === `${yyyy}${mm}`);
      const tomadasTodas = Array.isArray(p.tomadasNotas) ? p.tomadasNotas : [];
      const compPedida = `${yyyy}${mm}`;
      const tomadasPeriodo = (apiEscopo === 'ano'
        ? tomadasTodas.filter((n) => String(n.competencia || '').slice(0, 4) === yyyy)
        : tomadasTodas.filter((n) => String(n.competencia || '') === compPedida))
        .sort((a, b) => String(b.dataEmissao || '').localeCompare(String(a.dataEmissao || '')));
      setApiPreview({
        ...p,
        competencias: doPeriodo,
        tomadas: tomadasPeriodo.length,
        tomadasFora: tomadasTodas.length - tomadasPeriodo.length,
        tomadasNotas: tomadasPeriodo,
      });
      // Pré-seleciona o que foi pedido: mês → aquela competência (mesmo sem nota = ZERADO);
      // ano → as competências do ano que têm nota.
      if (apiEscopo === 'mes') {
        setApiSelecionadas(new Set([`${yyyy}${mm}`]));
      } else {
        // Ano todo: pré-seleciona Jan→mês atual (ou ano inteiro se for ano passado). Meses com
        // nota importam as notas; meses sem nota ficam ZERADO. Assim dá pra importar o ano
        // mesmo vindo tudo zerado (o contador destrava os meses que não quiser no "remover").
        setApiSelecionadas(new Set(compsPedidas));
      }
    } catch (e) {
      setApiErro(e?.message || 'Erro ao consultar NFS-e via API.');
    } finally {
      setApiCarregando(false);
    }
  }

  function voltarEscolhaPeriodo() {
    setApiPreview(null);
    setApiSelecionadas(new Set());
    setApiErro('');
  }

  function toggleCompApi(comp) {
    setApiSelecionadas((prev) => {
      const n = new Set(prev);
      if (n.has(comp)) n.delete(comp); else n.add(comp);
      return n;
    });
  }

  async function confirmarImportApi() {
    if (!empresaId || importandoApi) return;
    const comps = [...apiSelecionadas];
    if (!comps.length) { notificarToast('Selecione ao menos uma competência.', 'erro'); return; }
    setImportandoApi(true);
    setApiErro('');
    try {
      const r = await contabilService.importarFaturamentoApi(empresaId, comps);
      setApiResultado(r);
      notificarToast(
        `${Number(r?.importadas || 0).toLocaleString('pt-BR')} nota(s) importada(s) pela API NFS-e.`
      );
      irParaCompetenciaImportada(comps);
    } catch (e) {
      const mensagem = e?.message || 'Erro ao importar NFS-e via API.';
      notificarToast(mensagem, 'erro');
    } finally {
      setImportandoApi(false);
    }
  }

  const empresaSel = empresas.find((e) => String(e.id) === String(empresaId))
    || (embedded && cartao ? {
      id: cartao.empresa_id,
      nome_fantasia: cartao.nome_fantasia,
      razao_social: cartao.razao_social,
      cnpj: cartao.cnpj,
      municipio: cartao.municipio,
      uf: cartao.uf,
      numero_empresa: cartao.numero_empresa,
    } : null);
  const empresaNome = empresaSel?.nome_fantasia || empresaSel?.razao_social || painel?.empresa?.razaoSocial;
  const empresaNumero = String(empresaSel?.numero_empresa || cartao?.numero_empresa || '').trim() || null;
  const empresaCnpjFmt = empresaSel?.cnpj ? formatCnpj(empresaSel.cnpj) : null;
  const importViewOpen = embedded && importOpen;
  const empresaXmlMeta = [empresaNumero, empresaNome, empresaCnpjFmt].filter(Boolean).join(' · ');

  const stripLeading = useMemo(() => {
    if (!embedded || !empresaId) return null;
    return (
      <div className="eh-l3-chips">
        <HubStripChipButton
          disabled={!empresaId || importandoApi}
          active={apiModalOpen}
          title={!empresaId ? 'Selecione uma empresa primeiro' : 'Importa NFS-e direto da API (ADN — grátis). Precisa do certificado A1 da empresa.'}
          onClick={() => {
            if (apiModalOpen) fecharApiModal();
            else importarApi();
          }}
        >
          {importandoApi ? 'Importando…' : 'API NFS-e'}
        </HubStripChipButton>
        <HubStripChipButton
          disabled={!siegConfigurado}
          active={siegOpen}
          title={
            !siegConfigurado
              ? 'Cadastre a chave da SIEG em Configuração do escritório › Integração SIEG'
              : siegOpen
                ? 'Voltar aos lançamentos do faturamento'
                : 'Cofre SIEG — lote do escritório ou só esta empresa (NF-e, NFC-e, NFS-e…)'
          }
          onClick={() => {
            setSiegOpen((v) => {
              const next = !v;
              if (next) {
                setLogsOpen(false);
                setApiModalOpen(false);
                if (importOpen) fecharImportModal();
              }
              return next;
            });
          }}
        >
          API SIEG
        </HubStripChipButton>
        <HubStripChipButton
          disabled={!empresaId}
          active={importViewOpen && importFonte === 'xml'}
          title={
            !empresaId
              ? 'Selecione uma empresa primeiro'
              : 'NFS-e e NF-e/NFC-e — o sistema separa serviço/comércio e emitida/tomada'
          }
          onClick={() => {
            if (importViewOpen && importFonte === 'xml') {
              fecharImportModal();
            } else {
              setLogsOpen(false);
              setSiegOpen(false);
              setApiModalOpen(false);
              abrirImport('xml');
            }
          }}
        >
          XML
        </HubStripChipButton>
        <HubStripChipButton
          disabled={!empresaId}
          title={!empresaId ? 'Selecione uma empresa primeiro' : 'TXT Nota Paulistana (V.004/V.007) ou CSV Osasco'}
          active={importViewOpen && importFonte === 'sp_txt'}
          onClick={() => {
            if (importViewOpen && importFonte === 'sp_txt') fecharImportModal();
            else {
              setLogsOpen(false);
              setSiegOpen(false);
              setApiModalOpen(false);
              abrirImport('sp_txt');
            }
          }}
        >
          TXT/CSV
        </HubStripChipButton>
        <HubStripChipButton
          disabled={!empresaId || pgdasBloqueado}
          title={
            !empresaId
              ? 'Selecione uma empresa primeiro'
              : pgdasBloqueado
                ? 'Exige Conexão Receita configurada e testada (Config. escritório)'
                : 'Busca declarações PGDAS-D na Receita Federal'
          }
          onClick={abrirModalPgdas}
        >
          PGDAS-D
        </HubStripChipButton>
        <HubStripChipButton
          disabled={!empresaId}
          onClick={() => {
            setLogsOpen(false);
            setSiegOpen(false);
            setApiModalOpen(false);
            setImportFonte('xml');
            setImportErro('');
            setImportStep('upload');
            setPreviewItens([]);
            setManualOpen(true);
            setImportOpen(true);
          }}
        >
          + Manual
        </HubStripChipButton>
        {/* Separador: acima = fontes de importação · abaixo = consultar/sair. */}
        <span className="eh-l3-chips__sep" aria-hidden="true" />
        <HubStripChipButton
          disabled={!empresaId || gerandoPdf}
          title="Gera PDF do faturamento do período filtrado"
          onClick={abrirModalRelatorioPdf}
        >
          {gerandoPdf ? 'Gerando…' : 'PDF'}
        </HubStripChipButton>
        <HubStripChipButton
          disabled={!empresaId}
          active={logsOpen}
          title={
            !empresaId
              ? 'Selecione uma empresa primeiro'
              : logsOpen
                ? 'Voltar aos lançamentos do faturamento'
                : 'Histórico de importações — o que entrou, o que falhou e por quê (mês a mês)'
          }
          onClick={() => {
            setLogsOpen((v) => {
              const next = !v;
              if (next) {
                setSiegOpen(false);
                setApiModalOpen(false);
                if (importOpen) fecharImportModal();
              }
              return next;
            });
          }}
        >
          Logs
        </HubStripChipButton>
        {siegOpen ? (
          <>
            <span className="eh-l3-chips__sep" aria-hidden="true" />
            <HubStripChipButton
              active={siegAba === 'lote'}
              aria-selected={siegAba === 'lote'}
              onClick={() => setSiegAba('lote')}
              title={siegLoteVivo && siegAba !== 'lote' ? 'Lote SIEG em andamento' : undefined}
            >
              Lote{siegLoteVivo && siegAba !== 'lote' ? ' · em andamento' : ''}
            </HubStripChipButton>
            <HubStripChipButton
              active={siegAba === 'empresa'}
              aria-selected={siegAba === 'empresa'}
              disabled={!empresaId}
              title={
                !empresaId
                  ? 'Selecione uma empresa na lista'
                  : (siegUnitVivo && siegAba !== 'empresa' ? 'Importação desta empresa em andamento' : undefined)
              }
              onClick={() => setSiegAba('empresa')}
            >
              Esta empresa{siegUnitVivo && siegAba !== 'empresa' ? ' · em andamento' : ''}
            </HubStripChipButton>
          </>
        ) : null}
      </div>
    );
  }, [
    embedded,
    empresaId,
    importandoApi,
    gerandoPdf,
    importarApi,
    abrirImport,
    abrirModalRelatorioPdf,
    pgdasBloqueado,
    logsOpen,
    siegOpen,
    siegAba,
    siegLoteVivo,
    siegUnitVivo,
    siegConfigurado,
    apiModalOpen,
    importOpen,
    importFonte,
    importViewOpen,
    fecharImportModal,
  ]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId || logsOpen || siegOpen || apiModalOpen || importViewOpen) return null;
    return (
      <>
        <HubStripPillSelect label="Ano" id="fat-ano" value={ano || ''} onChange={(e) => setAno(e.target.value)}>
          <option value="todos">Todos os anos</option>
          {anosOpcoes.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </HubStripPillSelect>
        <HubStripPillSelect label="Mês" id="fat-mes" value={mes || ''} onChange={(e) => setMes(e.target.value)}>
          <option value="todos">Todos os meses</option>
          {MESES.map((label, i) => (
            <option key={label} value={i + 1}>
              {label}
            </option>
          ))}
        </HubStripPillSelect>
      </>
    );
  }, [embedded, empresaId, ano, mes, anosOpcoes, logsOpen, siegOpen, apiModalOpen, importViewOpen]);

  useRegisterHubModuleStrip(embedded && !!empresaId, stripLeading, stripTrailing);

  /** Modal único (shell do preview) — upload → ler → confirmar → analisar → revisar → gravar. */
  const importTituloModal = manualOpen
    ? 'Lançamento manual'
    : importStep === 'upload'
      ? (importFonte === 'sp_txt'
        ? 'Importar TXT/CSV — SP ou Osasco'
        : 'Importar faturamento')
      : '';
  const importHintModal = manualOpen
    ? 'Informe valor e competência sem XML.'
    : importStep === 'preview'
      ? 'Confira tipo (serviço/comércio) e sentido (emitida/tomada) antes de gravar.'
      : importStep === 'analisando'
        ? 'Analisando o bloco — o resumo aparece aqui ao terminar.'
        : importStep === 'confirmar_pasta'
          ? 'Confirme o tamanho e os blocos; depois inicie a análise.'
          : importStep === 'lendo'
            ? 'Lendo os arquivos da pasta no navegador…'
            : importFonte === 'sp_txt'
              ? 'TXT Paulistana (V.004/V.007) ou CSV Osasco (Exportar Notas).'
              : 'NFS-e e NF-e/NFC-e; o sistema separa emitidas (faturamento) e tomadas (despesa).';

  const fatFiltroPeriodo = (
    <FiscalToolbar className={embedded ? 'hub-module-head__toolbar' : ''}>
      <FiscalToolbarField label="Ano" htmlFor="fat-ano" variant="ano">
        <FiscalToolbarSelect id="fat-ano" value={ano || ''} onChange={(e) => setAno(e.target.value)}>
          <option value="todos">Todos os anos</option>
          {anosOpcoes.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </FiscalToolbarSelect>
      </FiscalToolbarField>
      <FiscalToolbarField label="Mês" htmlFor="fat-mes" variant="mes">
        <FiscalToolbarSelect id="fat-mes" value={mes || ''} onChange={(e) => setMes(e.target.value)}>
          <option value="todos">Todos os meses</option>
          {MESES.map((label, i) => (
            <option key={label} value={i + 1}>
              {label}
            </option>
          ))}
        </FiscalToolbarSelect>
      </FiscalToolbarField>
    </FiscalToolbar>
  );

  const importAvisoPausaAutomatica = importStep === 'preview'
    && !importResultado
    && /arquivos analisados.*autom[aá]tico pausa/i.test(importErro || '');

  const importXmlCompacto = importFonte === 'xml' && !manualOpen;
  const etapaVisualXml = importResultado || (revisaoXml && revisaoXmlModo === 'resultado') ? 4
    : importStep === 'preview' ? 3 : importStep === 'analisando' ? 2 : 1;
  const detalhesAnalise = previewZerado || previewOk.length > 0 || previewCanceladas.length > 0
    || previewGrupos.length > 0 || previewAccordions.length > 0;
  const tituloResultadoXml = importResultado?.cancelado ? 'Gravação interrompida'
    : importResultado?.falhas ? (importResultado.salvos > 0 ? 'Importação com falhas' : 'Gravação não concluída')
      : importResultado?.temProximoBloco ? 'Progresso da importação'
        : importResultado?.salvos || importResultado?.zerado ? 'Importação concluída' : 'Nenhuma nota nova gravada';

  const importHeaderResumo = [
    pastaSessao ? `Pasta ${pastaSessao.nomePasta}` : null,
    pastaSessao ? `${pastaSessao.totalArquivos.toLocaleString('pt-BR')} arquivos` : null,
    pastaSessao?.mbLabel || null,
    pastaSessao ? `${pastaSessao.blocos.length} bloco${pastaSessao.blocos.length === 1 ? '' : 's'}` : null,
    pastaSessao?.cruzamentoOk
      ? `${(pastaSessao.novosEstimados || 0).toLocaleString('pt-BR')} novos`
      : null,
    pastaSessao?.cruzamentoOk
      ? `${(pastaSessao.jaNoBancoEstimado || 0).toLocaleString('pt-BR')} no banco`
      : null,
    pastaSessao?.cruzamentoOk && pastaSessao.semChaveNoNome > 0
      ? `${pastaSessao.semChaveNoNome.toLocaleString('pt-BR')} sem chave`
      : null,
    importStep === 'preview' && previewCanceladas.length > 0
      ? `${previewCanceladas.length.toLocaleString('pt-BR')} canceladas`
      : null,
    importStep === 'preview' && previewDup.length > 0
      ? `${previewDup.length.toLocaleString('pt-BR')} já no fat`
      : null,
    importStep === 'preview' && previewGrupoSemData
      ? `${previewGrupoSemData.qtd.toLocaleString('pt-BR')} sem data`
      : null,
    pastaSessao?.salvosAcumulados > 0
      ? `${pastaSessao.salvosAcumulados.toLocaleString('pt-BR')} salvos`
      : null,
  ].filter(Boolean);
  const resumoHeaderXml = pastaSessao?.blocos.length > 1 ? [rotuloBloco(pastaSessao)] : [];

  const pastaCompetencias = [...new Set(pastaSessao?.competenciasPath || [])]
    .filter((comp) => /^\d{6}$/.test(String(comp)))
    .sort();
  const pastaPeriodoLabel = pastaCompetencias.length
    ? `${formatCompetencia(pastaCompetencias[0])}${pastaCompetencias.length > 1 ? ` a ${formatCompetencia(pastaCompetencias[pastaCompetencias.length - 1])}` : ''}`
    : 'será confirmado durante a análise';

  const importFlowInner = (
    <>
            <div className={`fat-modal__header fat-modal__header--import${importViewOpen ? ' fatxml-flow__status' : ''}`}>
              {importTituloModal && !importViewOpen ? (
                <h3 className="fat-modal__title">{importTituloModal}</h3>
              ) : null}

              {!importViewOpen ? (
              <p className="fat-import-meta-line" aria-label="Empresa">
                {[
                  empresaNumero || null,
                  empresaNome || 'Empresa selecionada',
                  empresaCnpjFmt || null,
                ].filter(Boolean).join('  ·  ')}
              </p>
              ) : null}

              {pastaSessao && !manualOpen ? (
                <p className="fat-import-meta-line" aria-label="Sessão de importação">
                  {[
                    `Pasta ${pastaSessao.nomePasta}`,
                    `${pastaSessao.totalArquivos.toLocaleString('pt-BR')} arquivos · ${pastaSessao.mbLabel}`,
                    pastaSessao.blocos.length > 1
                      ? `${pastaSessao.blocos.length} blocos${
                        (importStep === 'analisando' || importStep === 'preview' || importStep === 'lendo')
                          ? ` · ${rotuloBloco(pastaSessao)}`
                          : ''
                      }`
                      : '1 bloco',
                    pastaSessao.cruzamentoOk
                      ? `Cruzamento ${(pastaSessao.novosEstimados || 0).toLocaleString('pt-BR')} novos · ${(pastaSessao.jaNoBancoEstimado || 0).toLocaleString('pt-BR')} no banco${
                        (pastaSessao.semChaveNoNome || 0) > 0
                          ? ` · ${(pastaSessao.semChaveNoNome || 0).toLocaleString('pt-BR')} sem chave`
                          : ''
                      }`
                      : null,
                    pastaSessao.salvosAcumulados > 0
                      ? `${pastaSessao.salvosAcumulados.toLocaleString('pt-BR')} salvos`
                      : null,
                  ].filter(Boolean).join('  ·  ')}
                </p>
              ) : null}

              {importStep === 'preview' && !manualOpen && !previewZerado && (previewOk.length > 0 || previewCanceladas.length > 0 || previewDup.length > 0 || previewGrupoSemData || previewCancOrfao.length > 0 || previewErrForaQtd > 0) ? (
                <p className="fat-import-meta-line fat-import-meta-line--sec" aria-label="Avisos do bloco">
                  {[
                    `${previewCanceladas.length.toLocaleString('pt-BR')} canceladas`,
                    previewDup.length > 0 ? `${previewDup.length.toLocaleString('pt-BR')} já no fat` : null,
                    previewGrupoSemData ? `${previewGrupoSemData.qtd.toLocaleString('pt-BR')} sem data` : null,
                    previewCancOrfao.length > 0 ? `${previewCancOrfao.length.toLocaleString('pt-BR')} canc. sem cupom` : null,
                    previewErrForaQtd > 0 ? `${previewErrForaQtd.toLocaleString('pt-BR')} fora da lista` : null,
                  ].filter(Boolean).join('  ·  ')}
                </p>
              ) : null}
              {importStep === 'preview' && !manualOpen && previewZerado ? (
                <p className="fat-import-meta-line fat-import-meta-line--sec">
                  {previewZerados.length} competência(s) sem movimento
                </p>
              ) : null}

              {!pastaSessao || manualOpen || !(importStep === 'confirmar_pasta' || importStep === 'analisando' || importStep === 'preview' || importStep === 'lendo') ? (
                <p className={importViewOpen ? 'fatxml-view__hint' : 'fat-modal__hint fat-modal__hint--compact'}>{importHintModal}</p>
              ) : null}
            </div>

            {importXmlCompacto && (
              <ol className="fat-xml-stage__steps" aria-label="Etapas da importação">
                {['Selecionar', 'Analisar', 'Revisar', 'Resultado'].map((label, i) => (
                  <li
                    key={label}
                    aria-current={etapaVisualXml === i + 1 ? 'step' : undefined}
                    data-done={etapaVisualXml > i + 1 ? 'true' : undefined}
                  >
                    <span aria-hidden="true">{etapaVisualXml > i + 1 ? '✓' : i + 1}</span>
                    {label}
                  </li>
                ))}
              </ol>
            )}
            {importStep === 'preview' && revisaoXml && !manualOpen ? (
              <FaturamentoRevisaoXml key={revisaoXml.id} revisao={revisaoXml} ocupado={importando}
                erro={importErro} onGravar={gravarSelecaoXml} modo={revisaoXmlModo}
                onModo={(m) => { setImportErro(''); setRevisaoXmlModo(m); }}
                errosLocais={errosLocaisXml} empresaCnpj={String(empresaSel?.cnpj || '').replace(/\D/g, '')}
                onFechar={fecharImportModalAposConcluir} onImportarMais={importarMaisXml}
                onHistorico={embedded ? () => { fecharImportModalAposConcluir(); setLogsOpen(true); } : undefined} />
            ) : (
            <div className={`fat-modal__body ui-scroll-y${importXmlCompacto ? ' fat-xml-stage__body' : ''}`}>
            {importStep === 'lendo' ? (
              <div className="fat-import-gravando" role="status" aria-live="polite">
                <div className="fat-import-gravando__linha">
                  <strong>{progressLabel || 'Carregando arquivos para análise…'}</strong>
                  {progressPct > 0 ? (
                    <span className="fat-import-gravando__pct">{progressPct}%</span>
                  ) : null}
                </div>
                <p className="fat-import-gravando__file">
                  {lendoPastaQtd > 0
                    ? `${lendoPastaQtd.toLocaleString('pt-BR')} arquivos encontrados`
                    : 'Recebendo a pasta do navegador…'}
                </p>
                <div className="fat-progress__track fat-import-gravando__track">
                  <div
                    className={`fat-progress__bar${progressPct > 0 ? '' : ' fat-progress__bar--indeterminate'}`}
                    style={progressPct > 0 ? { width: `${progressPct}%` } : undefined}
                  />
                </div>
              </div>
            ) : null}
            {importStep === 'analisando' ? (
              <div className="fat-import-gravando" role="status" aria-live="polite">
                {importXmlCompacto && <h3 className="fat-xml-stage__title">Analisando {(pastaSessao?.totalArquivos || 0).toLocaleString('pt-BR')} arquivo(s)</h3>}
                <div className="fat-import-gravando__linha">
                  {(!importXmlCompacto || progressLabel) && <strong>{progressLabel || 'Analisando arquivos…'}</strong>}
                  {progressPct > 0 ? (
                    <span className="fat-import-gravando__pct">{progressPct}%</span>
                  ) : null}
                </div>
                {progressFileName ? (
                  <p className="fat-import-gravando__file" title={progressFileName}>{progressFileName}</p>
                ) : null}
                <div className="fat-progress__track fat-import-gravando__track">
                  <div
                    className={`fat-progress__bar${progressPct > 0 ? '' : ' fat-progress__bar--indeterminate'}`}
                    style={progressPct > 0 ? { width: `${progressPct}%` } : undefined}
                  />
                </div>
                {importXmlCompacto && faseAnaliseXml ? (
                  <ol className="fat-xml-review__fases">
                    <li data-estado={faseAnaliseXml === 'enviando' ? 'atual' : 'feito'}>Ler e enviar os arquivos</li>
                    <li data-estado={faseAnaliseXml === 'servidor' ? 'atual' : 'espera'}>Identificar cada arquivo: nota, cópia, aviso ou erro</li>
                    <li data-estado={faseAnaliseXml === 'servidor' ? 'atual' : 'espera'}>Classificar: emitida, tomada, cancelada; receita ou não</li>
                  </ol>
                ) : null}
              </div>
            ) : null}
            {importando && importStep === 'preview' && !importResultado && !revisaoXml ? (
              <div className="fat-import-gravando" role="status" aria-live="polite">
                <div className="fat-import-gravando__linha">
                  <strong>{progressLabel || 'Gravando notas no banco…'}</strong>
                  {progressPct > 0 ? (
                    <span className="fat-import-gravando__pct">{progressPct}%</span>
                  ) : null}
                </div>
                <div className="fat-progress__track fat-import-gravando__track">
                  <div
                    className={`fat-progress__bar${progressPct > 0 ? '' : ' fat-progress__bar--indeterminate'}`}
                    style={progressPct > 0 ? { width: `${progressPct}%` } : undefined}
                  />
                </div>
              </div>
            ) : null}
            {importResultado && (
              <div
                className={`fat-import-resultado${importResultado.falhas > 0 && !(importResultado.salvos > 0) ? ' fat-import-resultado--erro-total' : ''}${importResultado.salvos > 0 && !(importResultado.falhas > 0) ? ' fat-import-resultado--ok' : ''}`}
                role="status"
              >
                {importXmlCompacto && <h3 className="fat-xml-stage__title">{tituloResultadoXml}</h3>}
                <div className="fat-import-resultado__linha">
                  {pastaSessao && pastaSessao.blocos.length > 1 ? (
                    <span className="fat-import-resultado__bloco">
                      Bloco {pastaSessao.indice + 1}/{pastaSessao.blocos.length}
                    </span>
                  ) : null}
                  {importResultado.salvos > 0 ? (
                    <span className="fat-import-resultado__ok">
                      {importResultado.salvos.toLocaleString('pt-BR')} {importXmlCompacto ? 'nota(s) gravada(s)' : 'salva(s) com sucesso'}
                      {importResultado.pastaConcluida && pastaSessao?.salvosAcumulados
                        ? ` · total ${pastaSessao.salvosAcumulados.toLocaleString('pt-BR')}`
                        : ''}
                    </span>
                  ) : null}
                  {importResultado.falhas > 0 ? (
                    <span className="fat-import-resultado__falha">
                      {importXmlCompacto && importResultado.lotesFalhos
                        ? 'O servidor recusou o envio'
                        : `${importResultado.falhas.toLocaleString('pt-BR')} com erro`}
                      {!importXmlCompacto && importResultado.lotesFalhos > 0
                        ? ` · ${importResultado.lotesFalhos} lote(s) falhou`
                        : ''}
                    </span>
                  ) : null}
                  {!(importResultado.salvos > 0) && !(importResultado.falhas > 0) ? (
                    <span className="fat-import-resultado__neutro">
                      {importResultado.zerado ? 'Competência zerada registrada'
                        : importResultado.aguardandoBlocos ? 'Bloco recebido. A gravação aguarda o fim da pasta.'
                          : 'Nada gravado neste passo'}
                    </span>
                  ) : null}
                </div>
                {importResultado.erros?.length ? (
                  <details className="fat-import-resultado__detalhes">
                    <summary>Ver motivos das falhas</summary>
                    <ul>
                      {importResultado.erros.map((msg, idx) => (
                        <li key={`er-${idx}`}>{msg}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            )}
            {importErro && !importResultado && !revisaoXml && (
              importAvisoPausaAutomatica ? (
                <div className="fat-import-pausa" role="status">
                  <span className="fat-import-pausa__icon" aria-hidden="true">!</span>
                  <div className="fat-import-pausa__copy">
                    <strong>{previewItens.length.toLocaleString('pt-BR')} arquivos analisados</strong>
                    <span>Com muitos XML, o processamento automático pausa para sua revisão.</span>
                    <span>Confira os documentos e salve este bloco para continuar.</span>
                  </div>
                </div>
              ) : (
                <div className="fat-import-resultado fat-import-resultado--erro-total">
                  <p className="fat-import-resultado__falha">{importErro}</p>
                </div>
              )
            )}
            {importPacoteCompactado && importStep === 'upload' && !manualOpen ? (
              <div className="fat-ocorrencia fat-ocorrencia--suporte fat-import-compactado" role="alert">
                <span className="fat-ocorrencia__qtd">{importPacoteCompactado.qtd.toLocaleString('pt-BR')}</span>
                <span className="fat-ocorrencia__copy">
                  <strong>Pacote compactado ainda não suportado</strong>
                  <small>Nenhum conteúdo desse pacote foi importado</small>
                </span>
                <a
                  className="fis-btn fis-btn--ghost fat-ocorrencia__acao"
                  href={hrefSuportePacoteCompactado({
                    pacote: importPacoteCompactado,
                    empresaNome,
                    empresaCnpj: empresaCnpjFmt,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <IconWhatsApp />
                  <span>Chamar suporte</span>
                </a>
                <div className="fat-import-compactado__texto">
                  A pasta contém arquivos ZIP/GZIP que podem guardar notas fiscais. O importador atual não abre essas camadas com segurança, por isso a análise foi interrompida sem ignorar arquivos.
                  {importPacoteCompactado.xmlEncontrados > 0
                    ? ` Também foram encontrados ${importPacoteCompactado.xmlEncontrados.toLocaleString('pt-BR')} XML soltos; eles não foram processados para evitar uma importação parcial.`
                    : ''}
                </div>
                <details className="fat-ocorrencia__details">
                  <summary>Ver arquivos detectados</summary>
                  <ul className="fat-preview-erro-grupo__lista">
                    {importPacoteCompactado.amostras.map((nome) => <li key={nome}>{nome}</li>)}
                  </ul>
                </details>
              </div>
            ) : null}

            {importStep === 'confirmar_pasta' && pastaSessao && (
              <section className="fat-pasta-confirm fat-pasta-confirm--decision" aria-labelledby="fat-confirm-title">
                <div className="fat-pasta-confirm__decision-head">
                  <span className="fat-pasta-confirm__decision-icon" aria-hidden="true"><IconFile /></span>
                  <span>
                    <strong id="fat-confirm-title">
                      {importXmlCompacto ? 'Conferir seleção'
                        : `${pastaSessao.totalArquivos.toLocaleString('pt-BR')} arquivo${pastaSessao.totalArquivos === 1 ? ' pronto' : 's prontos'} para análise`}
                    </strong>
                    {!importXmlCompacto && <small>Confira o período e escolha como deseja continuar.</small>}
                  </span>
                </div>

                {importXmlCompacto && (
                  <div className="fat-xml-stage__selection">
                    <span>
                      <strong title={pastaSessao.nomePasta}>{pastaSessao.nomePasta}</strong>
                      <small>{pastaSessao.totalArquivos.toLocaleString('pt-BR')} arquivo(s) selecionado(s)</small>
                    </span>
                    <button type="button" className="fis-btn fis-btn--ghost" onClick={cancelarSessaoPasta}>Trocar seleção</button>
                  </div>
                )}

                {pastaSessao.multiMes ? (
                  <div className="fat-pasta-confirm__dica fat-pasta-confirm__dica--meses" role="status">
                    <span className="fat-pasta-confirm__dica-num">{pastaSessao.qtdMeses}</span>
                    <span className="fat-pasta-confirm__dica-txt">
                      <strong>competências diferentes nesta seleção</strong>
                      <p>Para facilitar a conferência, recomendamos importar um mês por vez. Você também pode analisar todos os arquivos agora.</p>
                    </span>
                  </div>
                ) : null}

                <XmlImportDetails compact={false} label="Detalhes da seleção">
                <div className="fat-pasta-confirm__facts">
                  <span><small>Período no caminho</small><strong>{pastaPeriodoLabel}</strong></span>
                  <span><small>Arquivos a analisar</small><strong>{pastaSessao.totalArquivos.toLocaleString('pt-BR')}</strong></span>
                  {importXmlCompacto && (
                    <span className={(pastaSessao.ignorados?.length || 0) > 0 ? 'fat-pasta-confirm__fact--warning' : ''}>
                      <small>Ignorados (não entram)</small><strong>{(pastaSessao.ignorados?.length || 0).toLocaleString('pt-BR')}</strong>
                    </span>
                  )}
                  <span><small>{importXmlCompacto ? 'Já no faturamento (pelo nome)' : 'Já no banco'}</small><strong>{(pastaSessao.jaNoBancoEstimado || 0).toLocaleString('pt-BR')}</strong></span>
                  <span className={(pastaSessao.semChaveNoNome || 0) > 0 ? 'fat-pasta-confirm__fact--warning' : ''}>
                    <small>Sem chave no nome</small><strong>{(pastaSessao.semChaveNoNome || 0).toLocaleString('pt-BR')}</strong>
                  </span>
                </div>

                {(pastaSessao.semChaveNoNome || 0) > 0 ? (
                  <p className="fat-pasta-confirm__key-help">
                    <strong>O que significa “sem chave”?</strong> O nome desses arquivos não permite compará-los previamente com o banco. Isso não indica arquivo inválido: as notas serão abertas e conferidas durante a análise.
                  </p>
                ) : null}
                </XmlImportDetails>

                {importXmlCompacto && Object.keys(pastaSessao.subpastas || {}).length > 1 && (
                  <div className="fat-xml-review__subpastas">
                    <strong>Por subpasta</strong>
                    <ul>{Object.entries(pastaSessao.subpastas).sort().map(([nome, n]) => (
                      <li key={nome}><span>{nome}</span><span>{n.toLocaleString('pt-BR')}</span></li>
                    ))}</ul>
                  </div>
                )}
                {importXmlCompacto && (pastaSessao.ignorados?.length || 0) > 0 && (
                  <details className="fat-xml-stage__details" open={pastaSessao.ignorados.length <= 10}>
                    <summary>{pastaSessao.ignorados.length.toLocaleString('pt-BR')} arquivo(s) não entram na análise</summary>
                    <ul className="fat-xml-review__event-files">
                      {pastaSessao.ignorados.slice(0, 200).map((item, i) => <li key={i}>{item.nome} · {item.motivo}</li>)}
                    </ul>
                    {pastaSessao.ignorados.length > 200 && <p>… e mais {(pastaSessao.ignorados.length - 200).toLocaleString('pt-BR')}.</p>}
                  </details>
                )}

                {pastaRiscoPrecisaAck ? (
                  <div className="fat-pasta-confirm__info" role="status">
                    <p>
                      Volume alto
                      {pastaSessao.totalArquivos
                        ? ` (${pastaSessao.totalArquivos.toLocaleString('pt-BR')} arquivos · ${pastaSessao.mbLabel})`
                        : ''}
                      {pastaSessao.blocos.length > 1
                        ? ` · ${pastaSessao.blocos.length} blocos`
                        : ''}
                      . Não feche o navegador até terminar.
                    </p>
                    <label className="fat-pasta-confirm__risco-ack">
                      <input
                        type="checkbox"
                        checked={pastaRiscoAck}
                        onChange={(e) => setPastaRiscoAck(e.target.checked)}
                      />
                      <span>Entendi — quero começar</span>
                    </label>
                  </div>
                ) : (
                  null
                )}

                {!importXmlCompacto && <XmlImportDetails compact={false} label="Opções de automação">
                <div className="fat-pasta-confirm__modes" role="group" aria-label="Modo da importação">
                  <label className={`fat-pasta-auto fat-pasta-auto--choice${pastaAuto ? ' fat-pasta-auto--selected' : ''}`}>
                    <input type="checkbox" checked={pastaAuto} onChange={(e) => alterarPastaAuto(e.target.checked)} />
                    <span><strong>Automático com revisão</strong><small>Analisa e espera você confirmar o salvamento</small></span>
                  </label>
                  <label className={`fat-pasta-auto fat-pasta-auto--choice${pastaAutoCompleto ? ' fat-pasta-auto--selected' : ''}`}>
                    <input type="checkbox" checked={pastaAutoCompleto} onChange={(e) => alterarPastaAutoCompleto(e.target.checked)} />
                    <span><strong>Automático completo</strong><small>Analisa, salva e continua sozinho após 15 segundos</small></span>
                  </label>
                </div>
                </XmlImportDetails>}

                <div className="fat-pasta-confirm__decision-actions">
                  {!importXmlCompacto && <button type="button" className="fis-btn fis-btn--ghost" onClick={cancelarSessaoPasta}>Escolher outra pasta</button>}
                  <button
                    type="button"
                    className="fis-btn"
                    disabled={!pastaPodeIniciarAnalise}
                    title={!pastaPodeIniciarAnalise ? 'Marque que entendeu o risco antes de começar' : undefined}
                    onClick={iniciarBlocoPasta}
                  >
                    {`Analisar ${pastaSessao.totalArquivos.toLocaleString('pt-BR')} arquivo${pastaSessao.totalArquivos === 1 ? '' : 's'}${(pastaAuto || pastaAutoCompleto) && pastaPodeIniciarAnalise && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`}
                  </button>
                </div>
              </section>
            )}

            {importStep === 'preview' && !manualOpen && !revisaoXml && (
              <>
                {importXmlCompacto && !importResultado && (
                  <div className="fat-xml-stage__review">
                    <div>
                      <h3 className="fat-xml-stage__title">Revisar e gravar</h3>
                      <span>{previewSalvar.length.toLocaleString('pt-BR')} documento(s) na prévia de gravação</span>
                    </div>
                    {!previewZerado && detalhesAnalise && (
                      <div className="fat-xml-stage__review-total">
                        <span>Faturamento na prévia</span>
                        <strong>{formatMoeda(previewTotal)}</strong>
                      </div>
                    )}
                  </div>
                )}
                {previewTomadasVazio && (
                  <div className="fat-bloco-banner fat-bloco-banner--compact" role="status">
                    <strong>Nenhuma nota recebida no período</strong>
                    <span>Este arquivo não altera o faturamento e não registra mês zerado. Pode continuar para o próximo arquivo.</span>
                  </div>
                )}
                {pastaHaSemDataRecuperavel && previewSalvar.length === 0 && !previewZerado ? (
                  <div className="fat-bloco-banner fat-bloco-banner--compact" role="status">
                    <strong>Há notas novas sem data</strong>
                    <span>
                      {previewSemDataRecuperavel.length.toLocaleString('pt-BR')} NFS-e podem entrar com a data da pasta
                      {previewSemDataRecuperavel.some((i) => i.sentido === 'tomada')
                        ? ' (há tomadas)'
                        : ''}
                      {previewDup.length > 0
                        ? ` · ${previewDup.length.toLocaleString('pt-BR')} já no faturamento`
                        : ''}
                      {previewErrForaQtd > 0
                        ? ` · ${previewErrForaQtd.toLocaleString('pt-BR')} auxiliares`
                        : ''}
                      {' — use o botão no card abaixo'}
                    </span>
                  </div>
                ) : pastaBlocoSemNadaNovo ? (
                  <div className="fat-bloco-banner fat-bloco-banner--compact" role="status">
                    <strong>Nada novo</strong>
                    <span>
                      {previewDup.length > 0
                        ? `${previewDup.length.toLocaleString('pt-BR')} já no faturamento`
                        : 'Nenhuma nota nova'}
                      {previewErrForaQtd > 0
                        ? ` · ${previewErrForaQtd.toLocaleString('pt-BR')} auxiliares`
                        : ''}
                      {pastaTemProximoBloco
                        ? ' — pule para o próximo bloco'
                        : ' — pasta analisada'}
                    </span>
                  </div>
                ) : null}

                {(detalhesAnalise || previewGrupoSemData) && (
                  <>
                  {detalhesAnalise && (
                  <XmlImportDetails compact={importXmlCompacto} label="Ver totais e documentos da prévia" defer>
                  <div className="fat-preview-secao">
                    <p className="fis-label">Resumo</p>

                {!previewZerado && (previewOk.length > 0 || previewCanceladas.length > 0) && (
                  <div className="fat-preview-totais">
                    {previewRepetidasPasta > 0 ? (
                      <p className="fat-preview-totais__hint" style={{ gridColumn: '1 / -1', margin: 0, fontSize: '0.85rem', opacity: 0.85 }}>
                        Totais por chave única — {previewRepetidasPasta.toLocaleString('pt-BR')} arquivo(s) repetido(s) na pasta não entram na soma (no salvar viram duplicada).
                      </p>
                    ) : null}
                    <div className="fat-preview-totais__row fat-preview-totais__row--unica">
                      <div className="fat-preview-totais__card fat-preview-totais__card--servico">
                        <span className="fat-preview-totais__label">
                          Serviços{previewServico.length ? ` (${previewServico.length})` : ''}
                        </span>
                        <strong>{formatMoeda(previewTotalServico)}</strong>
                      </div>
                      <div className="fat-preview-totais__card fat-preview-totais__card--comercio">
                        <span className="fat-preview-totais__label">
                          Comércio{previewComercio.length ? ` (${previewComercio.length})` : ''}
                        </span>
                        <strong>{formatMoeda(previewTotalComercio)}</strong>
                      </div>
                      <div className="fat-preview-totais__card fat-preview-totais__card--faturamento">
                        <span className="fat-preview-totais__label">Faturamento</span>
                        <strong>{formatMoeda(previewTotal)}</strong>
                      </div>
                      <div
                        className="fat-preview-totais__card fat-preview-totais__card--cancel"
                        title="Soma das notas/cupons cancelados neste bloco (não entram no faturamento)"
                      >
                        <span className="fat-preview-totais__label">
                          Canceladas{previewCanceladas.length ? ` (${previewCanceladas.length})` : ''}
                        </span>
                        <strong>{formatMoeda(previewTotalCanceladas)}</strong>
                      </div>
                      {previewTomadas.length > 0 ? (
                        <div className="fat-preview-totais__card fat-preview-totais__card--tomada">
                          <span className="fat-preview-totais__label">
                            Tomadas ({previewTomadas.length})
                          </span>
                          <strong>{formatMoeda(previewTotalTomadas)}</strong>
                        </div>
                      ) : null}
                      {previewForaFat.length > 0 ? (
                        <div className="fat-preview-totais__card" title="Remessa, transferência, baixa de estoque etc. — salvas, sem contar no fat">
                          <span className="fat-preview-totais__label">
                            Fora fat ({previewForaFat.length})
                          </span>
                          <strong>{formatMoeda(previewTotalForaFat)}</strong>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}

                {previewZerados.length > 0 && (
                  <p className="fat-preview-aviso" style={{ marginTop: 8 }}>
                    Competências sem notas emitidas: {previewZerados.map((m) => formatCompetencia(m.competencia)).join(', ')}.
                    Serão registradas junto com a confirmação deste bloco.
                  </p>
                )}
                  </div>

                {previewGrupos.length > 0 && (
                  <div className="fat-preview-secao">
                    <p className="fis-label">Por competência</p>
                    <div className="fat-preview-comp-wrap">
                      <table className="fis-table fis-table--compact fat-preview-comp-table">
                        <thead>
                          <tr>
                            <th>Competência</th>
                            <th className="r">Serviços</th>
                            <th className="r">Comércio</th>
                            <th className="r">Tomadas</th>
                            <th className="r">Canceladas</th>
                            <th className="r">Faturamento</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewGrupos.map((g) => {
                            const fat = g.totalServico + g.totalComercio;
                            return (
                              <tr key={g.competencia}>
                                <td>
                                  <strong>{formatCompetencia(g.competencia)}</strong>
                                  <span className="fat-preview-comp-qtd">
                                    {g.qtdServico + g.qtdComercio + g.qtdTomadas} nota(s)
                                    {g.canceladas > 0 ? ` · ${g.canceladas} canc.` : ''}
                                  </span>
                                </td>
                                <td className="r">
                                  <span className="fat-preview-comp-val fat-preview-comp-val--servico">
                                    {formatMoeda(g.totalServico)}
                                  </span>
                                  {g.qtdServico > 0 && (
                                    <span className="fat-preview-comp-qtd">{g.qtdServico}x</span>
                                  )}
                                </td>
                                <td className="r">
                                  <span className="fat-preview-comp-val fat-preview-comp-val--comercio">
                                    {formatMoeda(g.totalComercio)}
                                  </span>
                                  {g.qtdComercio > 0 && (
                                    <span className="fat-preview-comp-qtd">{g.qtdComercio}x</span>
                                  )}
                                </td>
                                <td className="r">
                                  <span className="fat-preview-comp-val fat-preview-comp-val--tomada">
                                    {formatMoeda(g.totalTomadas)}
                                  </span>
                                  {g.qtdTomadas > 0 && (
                                    <span className="fat-preview-comp-qtd">{g.qtdTomadas}x</span>
                                  )}
                                </td>
                                <td className="r">
                                  <span className="fat-preview-comp-val fat-preview-comp-val--cancel">
                                    {formatMoeda(g.totalCanceladas)}
                                  </span>
                                  {g.canceladas > 0 && (
                                    <span className="fat-preview-comp-qtd">{g.canceladas}x</span>
                                  )}
                                </td>
                                <td className="r">
                                  <strong className="fat-preview-comp-val fat-preview-comp-val--fat">
                                    {formatMoeda(fat)}
                                  </strong>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        {previewGrupos.length > 1 && (
                          <tfoot>
                            <tr>
                              <td><strong>Total</strong></td>
                              <td className="r"><strong>{formatMoeda(previewTotalServico)}</strong></td>
                              <td className="r"><strong>{formatMoeda(previewTotalComercio)}</strong></td>
                              <td className="r"><strong>{formatMoeda(previewTotalTomadas)}</strong></td>
                              <td className="r">
                                <strong className="fat-preview-comp-val--cancel">
                                  {formatMoeda(previewTotalCanceladas)}
                                </strong>
                              </td>
                              <td className="r"><strong>{formatMoeda(previewTotal)}</strong></td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                )}

                {importXmlCompacto && <XmlPreviewDocuments itens={previewSalvar} />}
                {!importXmlCompacto && previewAccordions.length > 0 && previewSalvar.length <= 80 && (
                  <div className="fat-preview-secao fat-preview-acc">
                    <p className="fis-label">
                      Lançamentos ({previewSalvar.length})
                    </p>
                    <div className="fat-historico">
                      {previewAccordions.map((g) => {
                        const aberto = previewGrupoAberto === g.key;
                        const qtdAtivas = g.itens.length - g.canceladas;
                        return (
                          <div
                            key={g.key}
                            className={`fat-ano fat-preview-acc__grupo fat-preview-acc__grupo--${g.key}${aberto ? ' fat-ano--open' : ''}`}
                          >
                            <button
                              type="button"
                              className="fat-ano__head"
                              onClick={() => setPreviewGrupoAberto((atual) => (atual === g.key ? null : g.key))}
                            >
                              <span className="fat-ano__chevron">{aberto ? '▼' : '▶'}</span>
                              <span className="fat-ano__nome">{g.nome}</span>
                              <span className="fat-ano__qtd">
                                {qtdAtivas} ativa{qtdAtivas === 1 ? '' : 's'}
                                {g.canceladas > 0
                                  ? ` · ${g.canceladas} canc. ${formatMoeda(g.totalCanceladas || 0)}`
                                  : ''}
                              </span>
                              <span className="fat-ano__total">
                                {g.total > 0 || !g.canceladas
                                  ? formatMoeda(g.total)
                                  : formatMoeda(g.totalCanceladas || 0)}
                              </span>
                            </button>
                            {aberto && (
                              <div className="fat-preview-acc__body ui-scroll-y ui-scroll-x">
                                <table className="fis-table fis-table--compact">
                                  <thead>
                                    <tr>
                                      <th>Tipo</th>
                                      <th>Competência</th>
                                      <th>Arquivo</th>
                                      <th>Status</th>
                                      <th>Valor</th>
                                      <th>Contraparte</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {g.itens.map((it) => (
                                      <tr key={`${it.arquivo}-${it.chaveAcesso || it.numeroNfse}`}>
                                        <td>
                                          <span className="fis-tag" style={estiloBadgeTipo(it)}>
                                            {labelTipoNota(it)}
                                          </span>
                                        </td>
                                        <td>{formatCompetencia(it.competencia)}</td>
                                        <td style={{ fontSize: 11 }}>{it.arquivo}</td>
                                        <td>
                                          {it.status === 'cancelada' ? (
                                            <span className="fis-tag fat-tag--cancel">Cancelada</span>
                                          ) : it.status === 'fora_faturamento' || it.apenasContabil ? (
                                            <span className="fis-tag" title={it.motivo || ''} style={estiloBadgeTipo(it)}>
                                              Fora do fat
                                            </span>
                                          ) : it.status === 'aviso' ? (
                                            <span className="fis-tag fis-tag--info">Revisar</span>
                                          ) : (
                                            <span className="fis-tag fis-tag--ok">Ativa</span>
                                          )}
                                        </td>
                                        <td>
                                          {/evento:\s*cancelamento/i.test(String(it.tipoLabel || ''))
                                            ? formatMoeda(0)
                                            : formatMoeda(it.valorServico)}
                                          {it.valorNaoReceita > 0 && it.status !== 'fora_faturamento' ? (
                                            <span className="fat-preview-comp-qtd" title={it.motivo || ''}>
                                              {' '}→ fat {formatMoeda(it.valorReceita)}
                                            </span>
                                          ) : null}
                                        </td>
                                        <td>{it.contraparteNome || it.tomadorNome || it.prestadorNome || '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                </XmlImportDetails>
                )}
                {previewGrupoSemData ? (
                  <div className="fat-preview-erro-grupo fat-preview-erro-grupo--aviso">
                    <div className="fat-preview-erro-grupo__head">
                      <span
                        className="fis-tag"
                        style={{ borderColor: 'var(--warning, #b45309)', color: 'var(--warning, #b45309)' }}
                      >
                        {previewGrupoSemData.qtd} arquivo{previewGrupoSemData.qtd === 1 ? '' : 's'}
                      </span>
                      <strong className="fat-preview-erro-grupo__titulo">
                        {previewGrupoSemData.titulo}
                      </strong>
                    </div>
                    {previewSemDataRecuperavel.length > 0 ? (
                      <div className="fat-preview-erro-grupo__acoes">
                        <button
                          type="button"
                          className="fis-btn fis-btn--primary"
                          onClick={incluirComDataDaPasta}
                        >
                          Importar com data da pasta
                        </button>
                      </div>
                    ) : null}
                    <p className="fat-preview-erro-grupo__texto">{previewGrupoSemData.texto}</p>
                    {previewGrupoSemData.arquivos.length > 0 ? (
                      <details className="fat-preview-erro-grupo__details" open>
                        <summary>
                          Ver arquivos
                          {previewGrupoSemData.qtd > (previewGrupoSemData.itens?.length || previewGrupoSemData.arquivos.length)
                            ? ` (mostrando ${(previewGrupoSemData.itens?.length || previewGrupoSemData.arquivos.length)} de ${previewGrupoSemData.qtd})`
                            : ''}
                        </summary>
                        {Array.isArray(previewGrupoSemData.itens) && previewGrupoSemData.itens.length > 0 ? (
                          <div className="fat-preview-erro-grupo__tabela-wrap">
                            <table className="fat-preview-erro-grupo__tabela">
                              <thead>
                                <tr>
                                  <th>Arquivo</th>
                                  <th>Sentido</th>
                                  <th>Nº</th>
                                  <th>Valor</th>
                                  <th>Competência</th>
                                  <th>Contraparte</th>
                                </tr>
                              </thead>
                              <tbody>
                                {previewGrupoSemData.itens.map((it, idx) => (
                                  <tr key={`sem_data-row-${idx}-${it.arquivo || idx}`}>
                                    <td title={it.arquivo}>
                                      {(it.arquivo || '').replace(/\\/g, '/').split('/').filter(Boolean).pop()
                                        || basenameSeguro(it.arquivo)
                                        || '—'}
                                    </td>
                                    <td>
                                      {it.sentido === 'tomada' || it.sentido === 'emitida' ? (
                                        <span className="fis-tag" style={estiloBadgeTipo(it)}>
                                          {it.sentido === 'tomada' ? 'Tomada' : 'Emitida'}
                                        </span>
                                      ) : '—'}
                                    </td>
                                    <td>{it.numeroNfse || '—'}</td>
                                    <td>{formatMoeda(it.valorServico)}</td>
                                    <td>{formatCompetencia(it.competencia)}</td>
                                    <td title={it.contraparteDoc || ''}>
                                      {it.contraparteNome || it.prestadorNome || it.tomadorNome || '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <ul className="fat-preview-erro-grupo__lista">
                            {previewGrupoSemData.arquivos.map((nome, idx) => (
                              <li key={`sem_data-${idx}-${nome}`} title={nome}>{nome}</li>
                            ))}
                          </ul>
                        )}
                      </details>
                    ) : null}
                  </div>
                ) : null}
                  </>
                )}

                {(previewGruposSuporte.length > 0 || previewCancOrfao.length > 0 || previewGruposFora.length > 0) && (
                  <section className="fat-preview-ocorrencias" aria-labelledby="fat-ocorrencias-titulo">
                    <div className="fat-preview-ocorrencias__intro">
                      <strong id="fat-ocorrencias-titulo">Ocorrências do lote</strong>
                      <span>Itens que não viram venda nova ou exigem ação.</span>
                    </div>

                    {previewGruposSuporte.map((g) => (
                      <div className="fat-ocorrencia fat-ocorrencia--suporte" key={g.key}>
                        <span className="fat-ocorrencia__qtd">{g.qtd}</span>
                        <span className="fat-ocorrencia__copy">
                          <strong>{g.titulo}</strong>
                          <small>Não importado · precisa de implementação</small>
                        </span>
                        <a
                          className="fis-btn fis-btn--ghost fat-ocorrencia__acao"
                          href={hrefSuporteXmlNaoCompativel({
                            grupo: g,
                            empresaNome,
                            empresaCnpj: empresaCnpjFmt,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <IconWhatsApp />
                          <span>Chamar suporte</span>
                        </a>
                        <details className="fat-ocorrencia__details">
                          <summary>Ver diagnóstico</summary>
                          <p>{g.texto}</p>
                          <ul className="fat-preview-erro-grupo__lista">
                            {(g.itens || []).map((it, idx) => (
                              <li key={`${g.key}-suporte-${idx}-${it.arquivo || idx}`}>
                                {basenameSeguro(it.arquivo) || 'arquivo.xml'}
                                {it.motivo ? ` — ${it.motivo}` : ''}
                              </li>
                            ))}
                          </ul>
                        </details>
                      </div>
                    ))}

                    {previewCancOrfao.length > 0 ? (
                      <details className="fat-ocorrencia fat-ocorrencia--aviso">
                        <summary>
                          <span className="fat-ocorrencia__qtd">{previewCancOrfao.length}</span>
                          <span className="fat-ocorrencia__copy">
                            <strong>Cancelamento sem cupom/nota</strong>
                            <small>Não grava sozinho · falta o XML correspondente</small>
                          </span>
                          <span className="fat-ocorrencia__ver">Ver arquivos</span>
                        </summary>
                        <ul className="fat-preview-erro-grupo__lista">
                          {previewCancOrfao.map((it) => (
                            <li key={`orf-${it.arquivo}-${it.chaveAcesso || ''}`}>
                              {it.arquivo}{it.motivo ? ` — ${it.motivo}` : ''}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}

                    {previewGruposFora.map((g) => (
                      <details className={`fat-ocorrencia fat-ocorrencia--${g.tom}`} key={g.key}>
                        <summary>
                          <span className="fat-ocorrencia__qtd">{g.qtd}</span>
                          <span className="fat-ocorrencia__copy">
                            <strong>{g.titulo}</strong>
                            <small>{g.veredito || 'Não entra como venda nova'}</small>
                          </span>
                          <span className="fat-ocorrencia__ver">Ver arquivos</span>
                        </summary>
                        <p className="fat-ocorrencia__texto">{g.texto}</p>
                        {g.arquivos.length > 0 ? (
                          <ul className="fat-preview-erro-grupo__lista">
                            {g.arquivos.map((nome, idx) => (
                              <li key={`${g.key}-${idx}-${nome}`} title={nome}>{nome}</li>
                            ))}
                          </ul>
                        ) : null}
                      </details>
                    ))}
                  </section>
                )}

              </>
            )}

            {importStep === 'upload' && !manualOpen && (
              <>
                {importViewOpen || importFonte === 'xml' ? (
                  <>
                    <div className="fatxml-ops__intro">
                      <strong>Como deseja importar?</strong>
                      <span>Escolha a origem dos dados para começar.</span>
                    </div>
                    <div className="fatxml-ops" role="group" aria-label="Como importar">
                      <label className={`fatxml-op${importando ? ' fatxml-op--on' : ''}`}>
                        <input
                          ref={fileRef}
                          type="file"
                          accept={importFonte === 'sp_txt' ? '.txt,.csv,text/plain,text/csv' : '.xml,text/xml,application/xml'}
                          multiple
                          disabled={importando}
                          onChange={(e) => handleXmlFiles(e.target.files)}
                        />
                        <span className="fatxml-op__titulo">{importFonte === 'sp_txt' ? 'Arquivos .txt / .csv' : 'Arquivos .xml'}</span>
                        <span className="fatxml-op__hint">Um ou vários arquivos</span>
                      </label>
                      <div className="fatxml-op__pasta-wrap">
                        <button
                          type="button"
                          className={`fatxml-op${importando || importStep === 'lendo' || pastaAguardando ? ' fatxml-op--on' : ''}`}
                          disabled={importando || importStep === 'lendo' || pastaAguardando}
                          onClick={abrirImportPasta}
                          aria-busy={pastaAguardando || importStep === 'lendo'}
                        >
                          <span className="fatxml-op__titulo">
                            {pastaAguardando || importStep === 'lendo' ? (
                              <>
                                <span className="fat-drop__spinner" aria-hidden />
                                {pastaAguardando ? 'Carregando…' : 'Lendo…'}
                              </>
                            ) : (
                              'Importar pasta'
                            )}
                          </span>
                          <span className="fatxml-op__hint">
                            {pastaAguardando
                              ? 'Aguarde a pasta'
                              : 'Pasta do mês · processamento em blocos'}
                          </span>
                        </button>
                        <input
                          ref={folderRef}
                          type="file"
                          multiple
                          disabled={importando || pastaAguardando || importStep === 'lendo'}
                          className="fat-drop__hidden-input"
                          {...{ webkitdirectory: '', directory: '' }}
                          onChange={onFolderInputChange}
                        />
                      </div>
                      <button
                        type="button"
                        className="fatxml-op"
                        disabled={importando}
                        onClick={() => setManualOpen(true)}
                      >
                        <span className="fatxml-op__titulo">Manual</span>
                        <span className="fatxml-op__hint">Sem arquivo — valor + competência</span>
                      </button>
                    </div>
                    <p className="fatxml-ops__nota">
                      {importFonte === 'sp_txt' ? 'TXT e CSV São Paulo · CSV Osasco · emitidas e tomadas' : 'NFS-e, NF-e/NFC-e e CF-e SAT'} · até {FAT_IMPORT_MAX_MB_LABEL} por arquivo
                    </p>
                    {importXmlCompacto && revisoesXml.length > 0 && (
                      <section className="fat-xml-review__abertas" aria-label="Revisões em aberto">
                        {revisoesXml.map((r) => (
                          <div key={r.id} className="fat-xml-review__card fat-xml-review__card--aviso">
                            <h3>Revisão em aberto</h3>
                            <p>
                              {new Date(r.criadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                              {` · ${Number(r.arquivos || 0).toLocaleString('pt-BR')} arquivo(s)`}
                              {r.restantes ? ` · ${r.restantes.toLocaleString('pt-BR')} nota(s) sem gravar` : ''}
                              {r.pendentes ? ` · ${r.pendentes.toLocaleString('pt-BR')} aguardando decisão` : ''}
                              {r.erros ? ` · ${r.erros.toLocaleString('pt-BR')} arquivo(s) com erro` : ''}
                              {r.jaNoFaturamento ? ` · ${r.jaNoFaturamento.toLocaleString('pt-BR')} já no faturamento por outra importação` : ''}
                            </p>
                            {r.competencias?.length > 0 && (
                              <p><strong>{r.competencias.map((c) => `${c.slice(4, 6)}/${c.slice(0, 4)}`).join(', ')} {r.competencias.length === 1 ? 'fica parcial' : 'ficam parciais'}</strong>: o PGDAS fica travado até resolver.</p>
                            )}
                            <p className="fat-xml-review__acoes-inline">
                              <button type="button" className="fis-btn" disabled={importando} onClick={() => retomarRevisaoXml(r.id)}>Continuar revisão</button>
                              <button type="button" className="fis-btn fis-btn--ghost" disabled={importando} onClick={() => setDescartarRevisaoId(r.id)}>Descartar revisão</button>
                            </p>
                          </div>
                        ))}
                      </section>
                    )}
                  </>
                ) : (
                  <>
                <div className="fat-drop-stack">
                  <label className={`fat-drop ${importando ? 'fat-drop--active' : ''}`}>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".txt,.csv,text/plain,text/csv"
                      multiple
                      disabled={importando}
                      onChange={(e) => handleXmlFiles(e.target.files)}
                    />
                    <p className="fat-drop__title">
                      Clique ou arraste .txt (SP) ou .csv (Osasco)
                    </p>
                    <p className="fat-drop__hint">
                      SP: portal NFS-e emitidas → TXT V.004/V.007 · Osasco: Exportar Notas → CSV
                    </p>
                  </label>
                </div>
                <button
                  type="button"
                  className="fis-btn fis-btn--ghost fat-manual-toggle"
                  onClick={() => setManualOpen(true)}
                >
                  Ou lançar manualmente (sem XML)
                </button>
                  </>
                )}
              </>
            )}
            {manualOpen && importStep !== 'analisando' && importStep !== 'salvando' && (
              <form onSubmit={salvarManual}>
                <div className="fis-row">
                  <div>
                    <label className="fis-label">Valor R$</label>
                    <input className="fis-input" value={manualValor} onChange={(e) => setManualValor(e.target.value)} required />
                  </div>
                  <div>
                    <label className="fis-label">Competência (AAAAMM)</label>
                    <input
                      className="fis-input"
                      value={manualCompetencia}
                      onChange={(e) => setManualCompetencia(e.target.value)}
                      placeholder="202506"
                      required
                    />
                  </div>
                </div>
                <div className="fis-row">
                  <div>
                    <label className="fis-label">Tomador (opcional)</label>
                    <input className="fis-input" value={manualTomador} onChange={(e) => setManualTomador(e.target.value)} />
                  </div>
                </div>
                <label className="fis-label">Descrição</label>
                <input className="fis-input" value={manualDesc} onChange={(e) => setManualDesc(e.target.value)} placeholder="Serviço prestado…" />
                <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                  <button type="submit" className="fis-btn" disabled={salvandoManual}>
                    {salvandoManual ? 'Salvando…' : 'Salvar'}
                  </button>
                  <button type="button" className="fis-btn fis-btn--ghost" onClick={() => setManualOpen(false)}>
                    {importFonte === 'sp_txt' ? 'Voltar ao TXT/CSV' : 'Voltar ao XML'}
                  </button>
                </div>
              </form>
            )}
            </div>

            )}
            {!importXmlCompacto && pastaSessao && !manualOpen && (importStep === 'confirmar_pasta' || importStep === 'analisando' || importStep === 'preview' || importStep === 'lendo') ? (
              <div className="fat-import-pipeline" aria-label="Etapas da importação">
                <span className={`fat-pasta-confirm__step${importStep === 'confirmar_pasta' || importStep === 'lendo' ? ' fat-pasta-confirm__step--on' : ' fat-pasta-confirm__step--done'}`}><i aria-hidden="true">1</i><b>Confirmar</b></span>
                <span className={`fat-pasta-confirm__step${importStep === 'analisando' ? ' fat-pasta-confirm__step--on' : importStep === 'preview' ? ' fat-pasta-confirm__step--done' : ''}`}><i aria-hidden="true">2</i><b>Analisar</b></span>
                <span className={`fat-pasta-confirm__step${importStep === 'preview' && !importResultado?.temProximoBloco ? ' fat-pasta-confirm__step--on' : importResultado?.temProximoBloco ? ' fat-pasta-confirm__step--done' : ''}`}><i aria-hidden="true">3</i><b>Salvar</b></span>
                {pastaSessao.blocos.length > 1 ? (
                  <span className={`fat-pasta-confirm__step${importStep === 'preview' && importResultado?.temProximoBloco ? ' fat-pasta-confirm__step--on' : ''}`}><i aria-hidden="true">4</i><b>Próximo</b></span>
                ) : null}
              </div>
            ) : null}

            {importStep === 'lendo' && (
              <div className="fat-modal__footer fat-preview-actions">
                <button
                  type="button"
                  className="fis-btn fis-btn--ghost"
                  onClick={cancelarSessaoPasta}
                >
                  Cancelar
                </button>
              </div>
            )}

            {importStep === 'analisando' && (
              <div className="fat-modal__footer fat-preview-actions">
                {pastaSessao && !importXmlCompacto ? (
                  <label className="fat-pasta-auto fat-pasta-auto--footer">
                    <input type="checkbox" checked={pastaAuto || pastaAutoCompleto} disabled />
                    <span>{pastaAutoCompleto ? 'Automático completo' : 'Automático com revisão'}</span>
                  </label>
                ) : null}
                <button
                  type="button"
                  className="fis-btn fis-btn--ghost"
                  onClick={abortarImportacao}
                >
                  {importXmlCompacto ? 'Cancelar análise' : 'Abortar importação'}
                </button>
              </div>
            )}

            {importStep === 'preview' && !revisaoXml && (
              <div className="fat-modal__footer fat-preview-actions">
                {pastaSessao ? (
                  <XmlImportDetails compact={importXmlCompacto} label={`Automação${pastaAutoCompleto ? ' · Automático completo' : pastaAuto ? ' · Com revisão' : ''}`}>
                  <div className="fat-pasta-auto-group" role="group" aria-label="Modo automático">
                    <label className="fat-pasta-auto fat-pasta-auto--footer fat-pasta-auto--full">
                      <input type="checkbox" checked={pastaAutoCompleto} onChange={(e) => alterarPastaAutoCompleto(e.target.checked)} disabled={importando} />
                      <span>Automático completo{pastaAutoCompleto && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}</span>
                      <small>Salva e continua sozinho</small>
                    </label>
                    <label className="fat-pasta-auto fat-pasta-auto--footer">
                      <input type="checkbox" checked={pastaAuto} onChange={(e) => alterarPastaAuto(e.target.checked)} disabled={importando} />
                      <span>Automático com revisão{pastaAuto && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}</span>
                      <small>Você confirma o salvamento</small>
                    </label>
                  </div>
                  </XmlImportDetails>
                ) : null}
                {embedded && importXmlCompacto && importResultado && !importResultado.temProximoBloco
                  && (importResultado.salvos > 0 || importResultado.zerado) && (
                    <button type="button" className="fis-btn fis-btn--ghost" onClick={() => {
                      fecharImportModalAposConcluir();
                      setLogsOpen(true);
                    }}>
                      Ver histórico da importação
                    </button>
                  )}
                {importResultado?.temProximoBloco ? (
                  <>
                    <button
                      type="button"
                      className="fis-btn fis-btn--ghost"
                      disabled={importando}
                      onClick={fecharImportModalAposConcluir}
                    >
                      Parar e fechar
                    </button>
                    <button
                      type="button"
                      className="fis-btn"
                      disabled={importando}
                      onClick={continuarProximoBloco}
                    >
                      {`Analisar bloco ${(pastaSessao?.indice || 0) + 2} de ${pastaSessao?.blocos?.length || '?'}${(pastaAuto || pastaAutoCompleto) && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`}
                    </button>
                  </>
                ) : importResultado?.pastaConcluida || (importResultado?.salvos > 0 && !importResultado?.temProximoBloco && pastaSessao?.blocos?.length > 1) ? (
                  <>
                    <button
                      type="button"
                      className="fis-btn"
                      disabled={importando}
                      onClick={fecharImportModalAposConcluir}
                    >
                      {importXmlCompacto ? 'Fechar' : 'Fechar — tudo salvo'}
                    </button>
                  </>
                ) : importResultado?.salvos > 0 ? (
                  <>
                    <button
                      type="button"
                      className="fis-btn fis-btn--ghost"
                      disabled={importando}
                      onClick={() => {
                        setImportResultado(null);
                        setPastaSessao(null);
                        setImportStep('upload');
                      }}
                    >
                      Importar mais
                    </button>
                    <button
                      type="button"
                      className="fis-btn"
                      disabled={importando}
                      onClick={fecharImportModalAposConcluir}
                    >
                      {importXmlCompacto ? 'Fechar' : 'Fechar — tudo salvo'}
                    </button>
                  </>
                ) : importResultado ? (
                  <>
                    <p className="fat-bloco-done-hint">
                      {importResultado.falhas > 0
                        ? (importXmlCompacto ? 'Consulte os detalhes da falha.' : 'Nada novo gravado neste passo — veja os motivos acima.')
                        : 'Nada a gravar neste passo.'}
                    </p>
                    {pastaTemProximoBloco || importResultado.temProximoBloco ? (
                      <button
                        type="button"
                        className="fis-btn"
                        disabled={importando}
                        onClick={continuarProximoBloco}
                      >
                        {`Analisar próximo bloco${(pastaAuto || pastaAutoCompleto) && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="fis-btn"
                      disabled={importando}
                      onClick={fecharImportModalAposConcluir}
                    >
                      Fechar
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="fis-btn fis-btn--ghost"
                      disabled={importando}
                      onClick={() => {
                        if (pastaSessao) {
                          setImportStep('confirmar_pasta');
                          setPreviewItens([]);
                          setImportErro('');
                        } else {
                          setImportStep('upload');
                        }
                      }}
                    >
                      Voltar
                    </button>
                    {pastaBlocoSemNadaNovo && pastaTemProximoBloco ? (
                      <button
                        type="button"
                        className="fis-btn"
                        disabled={importando}
                        onClick={continuarProximoBloco}
                      >
                        {`Pular — analisar bloco ${pastaSessao.indice + 2}/${pastaSessao.blocos.length}${(pastaAuto || pastaAutoCompleto) && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`}
                      </button>
                    ) : pastaBlocoSemNadaNovo || previewTomadasVazio || (!podeConfirmarImport && previewItens.length > 0 && !previewZerado) ? (
                      <button
                        type="button"
                        className="fis-btn"
                        disabled={importando}
                        onClick={fecharImportModalAposConcluir}
                      >
                        Fechar — nada a gravar
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="fis-btn"
                        disabled={importando || !podeConfirmarImport}
                        onClick={confirmarImportacao}
                      >
                        {importando
                          ? 'Salvando…'
                          : previewZerado
                            ? `Confirmar mês zerado${(pastaAuto || pastaAutoCompleto) && pastaSessao && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`
                            : pastaSessao && pastaSessao.blocos.length > 1
                              ? `Salvar bloco ${pastaSessao.indice + 1}/${pastaSessao.blocos.length} (${previewSalvar.length})${(pastaAuto || pastaAutoCompleto) && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`
                              : pastaSessao
                                ? `Confirmar e salvar (${previewSalvar.length})${(pastaAuto || pastaAutoCompleto) && pastaAutoRestante != null ? ` · ${pastaAutoRestante}s` : ''}`
                                : `Confirmar e salvar (${previewSalvar.length})`}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
    </>
  );

  const pageInner = (
    <>
    <ConfirmModal
      open={!!descartarRevisaoId}
      title="Descartar revisão"
      message="As notas que ainda não foram gravadas saem desta revisão."
      detail="O que já foi gravado no faturamento continua lá. Para usar as demais, importe os arquivos de novo."
      confirmLabel="Descartar"
      cancelLabel="Voltar"
      variant="danger"
      loading={importando}
      onConfirm={confirmarDescartarRevisaoXml}
      onCancel={() => setDescartarRevisaoId(null)}
    />
    <ConfirmModal
      open={!!confirmExcluirNotaId}
      title="Excluir lançamento"
      message="Excluir este lançamento de faturamento?"
      detail="Esta ação não pode ser desfeita."
      confirmLabel="Excluir"
      cancelLabel="Cancelar"
      variant="danger"
      loading={excluindoNota}
      onConfirm={confirmarExcluirNota}
      onCancel={() => setConfirmExcluirNotaId(null)}
    />
    {tribNota && (
      <div className="fat-modal-overlay" onClick={() => !tribSalvando && setTribNota(null)}>
        <div className="fat-modal fat-modal--sm" onClick={(e) => e.stopPropagation()}>
          <h3 className="fat-modal__title">Tirar da apuração fiscal</h3>
          <p className="fat-modal__sub">
            Este lançamento <strong>continua na contabilidade</strong> como receita, mas
            <strong> sai da base fiscal</strong> (MIT/DCTFWeb/PIS/COFINS/ISS) — a apuração
            passa a considerá-lo zerado. Nada é apagado.
          </p>
          <div className="fat-trib-nota">
            <span>{formatMoeda(tribNota.valorServico)}</span>
            <span className="fat-trib-nota__desc">{tribNota.descricaoServico || '—'}</span>
          </div>
          <label className="fat-modal__label" htmlFor="trib-motivo">Motivo (fica na auditoria)</label>
          <textarea
            id="trib-motivo"
            className="ui-input"
            rows={3}
            value={tribMotivo}
            onChange={(e) => setTribMotivo(e.target.value)}
            placeholder="Ex.: Pix de reembolso/aporte, não é receita de serviço."
          />
          {tribErro && <p className="fat-modal__erro">{tribErro}</p>}
          <div className="fat-modal__acoes">
            <button type="button" className="ui-btn" onClick={() => setTribNota(null)} disabled={tribSalvando}>
              Cancelar
            </button>
            <button type="button" className="ui-btn-primary" onClick={confirmarNaoTributar} disabled={tribSalvando}>
              {tribSalvando ? 'Salvando…' : 'Não tributar'}
            </button>
          </div>
        </div>
      </div>
    )}
    <FiscalModulePage
      wide={!embedded}
      title={embedded ? undefined : 'Faturamento'}
      subtitle={embedded ? undefined : 'Consulte o faturamento por empresa e período. Importação de XML ou TXT São Paulo fica separada — não altera os filtros da consulta.'}
    >
      <div className={embedded ? 'fat-hub-layout' : 'ctr-split fat-page-split'}>
        {!embedded && (
        <FaturamentoEmpresaRail
          selectedId={empresaId}
          onSelect={(id) => setEmpresaId(id)}
        />
        )}

        <section className={`ctr-work fat-work-panel${embedded ? ' fat-work-panel--hub' : ' fat-scroll-y'}${!embedded && !empresaId ? ' fat-work-panel--empty' : ''}`}>
          {!embedded && !empresaId && (
            <div className="ctr-vazio">
              <strong>Selecione uma empresa na carteira</strong>
              Clique numa empresa ao lado para ver KPIs, gráficos e lançamentos de faturamento.
            </div>
          )}

          {empresaId && (
            <>
            <div className={embedded ? `fat-hub-body ui-scroll-y${(siegOpen || apiModalOpen || importViewOpen) ? ' fat-hub-body--flush fat-hub-body--sieg' : ''}` : undefined}>
            <>
              {!embedded && (
              <div className="ctr-work__head">
                <div>
                  <h2 className="ctr-work__nome">{empresaNome || 'Empresa'}</h2>
                  <p className="ctr-work__meta">
                    {empresaSel?.cnpj ? `${formatCnpj(empresaSel.cnpj)} · ` : ''}
                    {empresaSel?.municipio ? `${empresaSel.municipio}${empresaSel.uf ? `/${empresaSel.uf}` : ''} · ` : ''}
                    {analitico?.regimeLabel || painel?.empresa?.regime || '—'}
                  </p>
                </div>
              </div>
              )}

              {!embedded && !logsOpen && !siegOpen && !apiModalOpen && !importViewOpen && fatFiltroPeriodo}

              {embedded && !logsOpen && !siegOpen && !apiModalOpen && !importViewOpen && (
                <FiscalToolbar className="sn-view-toolbar">
                  <span className="sn-view-toolbar__title">Faturamento</span>
                </FiscalToolbar>
              )}

              {erro && !logsOpen && !siegOpen && !apiModalOpen && !importViewOpen && (
                <div className={embedded ? 'sn-view-aviso fat-erro-card' : 'fis-card fat-erro-card'} role="alert">
                  {erro}
                </div>
              )}

              {logsOpen ? (
                <FaturamentoLogsView
                  empresaId={empresaId}
                  empresaNome={empresaNome}
                  onVoltar={() => setLogsOpen(false)}
                />
              ) : siegOpen ? (
                <FaturamentoSiegView
                  aba={siegAba}
                  empresaId={empresaId}
                  empresaNome={empresaNome}
                  empresaNumero={empresaNumero}
                  empresaRegime={analitico?.regimeLabel || painel?.empresa?.regime || cartao?.regime_tributario || cartao?.regime || null}
                  empresaAnexos={cartao?.anexos_simples_efetivos || cartao?.anexos_simples_manual || cartao?.anexos_simples || []}
                  onVoltar={() => setSiegOpen(false)}
                  onImportado={() => { void carregar({ force: true }); }}
                  onAbrirRevisao={(id) => {
                    abrirImport('xml');
                    if (id) void retomarRevisaoXml(id);
                  }}
                />
              ) : apiModalOpen ? (
                <FaturamentoApiNfseView
                  empresaNome={empresaNome}
                  apiCarregando={apiCarregando}
                  apiErro={apiErro}
                  apiPreview={apiPreview}
                  apiResultado={apiResultado}
                  apiEscopo={apiEscopo}
                  setApiEscopo={setApiEscopo}
                  apiMesEsp={apiMesEsp}
                  setApiMesEsp={setApiMesEsp}
                  apiAnoEsp={apiAnoEsp}
                  setApiAnoEsp={setApiAnoEsp}
                  apiSelecionadas={apiSelecionadas}
                  setApiSelecionadas={setApiSelecionadas}
                  importandoApi={importandoApi}
                  onBuscar={buscarApiPeriodo}
                  onConfirmar={confirmarImportApi}
                  onToggleComp={toggleCompApi}
                  onVoltarPeriodo={voltarEscolhaPeriodo}
                  onVoltar={fecharApiModal}
                />
              ) : importViewOpen ? (
                <FaturamentoXmlView
                  titulo={importFonte === 'sp_txt' ? 'Importação de TXT/CSV' : 'Importação de XML'}
                  empresaMeta={empresaXmlMeta}
                  resumo={importXmlCompacto ? resumoHeaderXml : importHeaderResumo}
                  onVoltar={fecharImportModal}
                >
                  {importFlowInner}
                </FaturamentoXmlView>
              ) : (
              <div className={embedded ? 'sn-view-card fat-hub-analitico' : undefined}>
              <>
              <FaturamentoAnalitico
                dados={analitico}
                loading={loadingAnalitico}
                fontesResumo={painel?.resumo}
                aposResumo={(
              <div className="fat-lancamentos">
                {painel?.resumo?.importacao?.parcial && (
                  <div className="fat-xml-review__card fat-xml-review__card--aviso fat-xml-review__parcial" role="status">
                    <span><strong>Importação parcial.</strong> Há notas da importação XML sem decisão; o PGDAS deste mês fica travado até resolver.</span>
                    <button type="button" className="fis-btn fis-btn--ghost" onClick={() => abrirImport('xml')}>Continuar revisão</button>
                  </div>
                )}
                <h2 className="fis-sectiontitle">
                  Lançamentos
                  {painel?.filtro?.periodoLabel ? ` — ${painel.filtro.periodoLabel}` : ''}
                </h2>
                {loading || !periodoPronto || (empresaId && !painel && !erro) ? (
                  embedded ? (
                    <HubLoadingCentro text="Carregando faturamento…" />
                  ) : (
                    <HubLoadingCentro text="Carregando faturamento…" />
                  )
                ) : !painel ? (
                  <div className="fis-empty">Não foi possível carregar o faturamento.</div>
                ) : !painel.notas?.length && !painel.tomadas?.length && !painel.importacoesZeradas?.length && !painel.foraFaturamento?.length ? (
                  <div className="fis-empty">
                    {painel?.resumo?.importacaoConfirmada
                      ? 'Nenhum lançamento — faturamento zerado com importação confirmada.'
                      : 'Nenhum lançamento para este filtro.'}
                  </div>
                ) : (
                  <FaturamentoHistorico
                    notas={painel.notas}
                    tomadas={painel.tomadas}
                    importacoesZeradas={painel.importacoesZeradas}
                    foraFatPorTipo={painel.foraFatPorTipo}
                    filtroAno={ano}
                    filtroMes={mes}
                    empresaId={empresaId}
                    anexosSimples={cartao?.anexos_simples_efetivos || cartao?.anexos_simples_manual || []}
                    onExcluir={solicitarExcluirNota}
                    onToggleTributacao={solicitarToggleTributacao}
                  />
                )}
              </div>
                )}
              />
              </>
              </div>
              )}
            </>
            </div>
            </>
          )}
        </section>
      </div>

      {importOpen && !importViewOpen && (
        <div className="fat-modal-overlay" onClick={fecharImportModal}>
          <div
            className="fat-modal fat-modal--wide fat-modal--shell fat-modal--preview"
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="fat-modal__close fat-modal__close--corner" onClick={fecharImportModal} aria-label="Fechar">
              ×
            </button>
            {importFlowInner}
          </div>
        </div>
      )}

      {relatorioPdfOpen && (
        <div className="fat-modal-overlay" onClick={() => !gerandoPdf && setRelatorioPdfOpen(false)}>
          <div className="fat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="fat-modal__header">
              <div>
                <h3 className="fat-modal__title">Relatório PDF de faturamento</h3>
                <p className="fat-modal__subtitle">
                  {empresaNome || 'Empresa'} — período: {ano === 'todos' ? 'todos os anos' : ano}
                  {mes !== 'todos' ? ` / ${MESES[Number(mes) - 1] || mes}` : ''}
                </p>
              </div>
              <button type="button" className="fat-modal__close" onClick={() => setRelatorioPdfOpen(false)} aria-label="Fechar" disabled={gerandoPdf}>
                ×
              </button>
            </div>
            <div className="fat-modal__body">
              <p className="fis-label">Relatório de faturamento (receita / serviços por competência) — para enviar ao cliente.</p>
              <div className="fat-modal__footer" style={{ marginTop: 16, display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="fis-btn fis-btn--ghost" onClick={() => setRelatorioPdfOpen(false)} disabled={gerandoPdf}>
                  Cancelar
                </button>
                <button type="button" className="fis-btn" onClick={() => gerarRelatorioPdf()} disabled={gerandoPdf}>
                  {gerandoPdf ? 'Gerando…' : 'Gerar PDF'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pgdasOpen && (
        <div className="fat-modal-overlay" onClick={fecharPgdasModal}>
          <div className="fat-modal fat-modal--wide" onClick={(e) => e.stopPropagation()}>
            <div className="fat-modal__header">
              <div>
                <h3 className="fat-modal__title">Importar faturamento PGDAS-D</h3>
                <p className="fat-modal__subtitle">
                  {empresaNome || 'Empresa selecionada'} — busca declarações transmitidas na Receita Federal e grava
                  um total mensal por competência.
                </p>
              </div>
              <button type="button" className="fat-modal__close" onClick={fecharPgdasModal} aria-label="Fechar">
                ×
              </button>
            </div>

            <div className="fat-modal__body">
              {pgdasErro && (
                <div style={{ color: 'var(--error)', fontSize: 13, marginBottom: 10 }}>{pgdasErro}</div>
              )}

              {pgdasBloqueado && !receitaLoading ? (
                <p className="apu-hint apu-hint--warn" style={{ marginBottom: 12 }}>
                  Importar PGDAS-D exige Conexão Receita configurada e testada.
                  {' '}
                  <button
                    type="button"
                    className="fis-link-btn"
                    onClick={() => router.push('/config-escritorio')}
                  >
                    Abrir Config. escritório →
                  </button>
                  {' '}Enquanto isso, use XML, TXT SP ou lançamento manual.
                </p>
              ) : null}

              {!pgdasResult && (
                <>
                  <p className="fis-label">Período a importar</p>
                  <div className="fat-pgdas-opcoes">
                    {[
                      { v: '12', l: 'Últimos 12 meses' },
                      { v: '24', l: 'Últimos 24 meses' },
                      { v: 'todos', l: 'Todo o histórico (desde 2018 ou início da empresa)' },
                    ].map((op) => (
                      <label key={op.v} className="fat-pgdas-opcao">
                        <input
                          type="radio"
                          name="pgdas-alcance"
                          value={op.v}
                          checked={pgdasAlcance === op.v}
                          onChange={() => setPgdasAlcance(op.v)}
                          disabled={pgdasSyncing || pgdasBloqueado}
                        />
                        <span>{op.l}</span>
                      </label>
                    ))}
                  </div>
                  <p className="fis-subtitle sn-wizard__hint" style={{ marginTop: 12 }}>
                    Meses com notas XML/manual já importadas são preservados. Ao importar XML depois, o valor
                    PGDAS da competência é substituído pela soma das notas.
                  </p>
                  {pgdasSyncing && (
                    <div className="fat-progress" style={{ marginTop: 16 }}>
                      <p className="fat-progress__label">
                        Consultando a Receita Federal e gravando competências… (pode levar alguns minutos)
                      </p>
                      <div className="fat-progress__track">
                        <div className="fat-progress__bar fat-progress__bar--indeterminate" />
                      </div>
                    </div>
                  )}
                  <div className="fat-preview-actions" style={{ marginTop: 16 }}>
                    <button
                      type="button"
                      className="fis-btn fis-btn--ghost"
                      disabled={pgdasSyncing}
                      onClick={fecharPgdasModal}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="fis-btn"
                      disabled={pgdasSyncing || pgdasBloqueado}
                      onClick={executarSyncPgdas}
                    >
                      {pgdasSyncing ? 'Importando…' : 'Importar da Receita'}
                    </button>
                  </div>
                </>
              )}

              {pgdasResult && (
                <>
                  <div className="fat-preview-summary">
                    <span className="fis-tag fis-tag--ok">{pgdasResult.importados} importados</span>
                    {pgdasResult.ignorados > 0 && (
                      <span className="fis-tag fis-tag--info">{pgdasResult.ignorados} ignorados (já tinham XML)</span>
                    )}
                    {pgdasResult.semDeclaracao > 0 && (
                      <span className="fis-tag">{pgdasResult.semDeclaracao} sem declaração</span>
                    )}
                    {pgdasResult.semReceita > 0 && (
                      <span className="fis-tag">{pgdasResult.semReceita} sem receita identificada</span>
                    )}
                    {pgdasResult.erros > 0 && (
                      <span className="fis-tag" style={{ borderColor: 'var(--error)', color: 'var(--error)' }}>
                        {pgdasResult.erros} erros
                      </span>
                    )}
                    {pgdasResult.mock && <span className="fis-tag fis-tag--demo">ambiente simulado</span>}
                  </div>

                  <div className="fat-preview-table-wrap fat-preview-table-wrap--tall ui-scroll-y ui-scroll-x">
                    <table className="fis-table fis-table--compact">
                      <thead>
                        <tr>
                          <th>Competência</th>
                          <th>Status</th>
                          <th>Valor</th>
                          <th>Observação</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(pgdasResult.resultados || []).map((r) => (
                          <tr key={r.competencia}>
                            <td>{formatCompetencia(r.competencia)}</td>
                            <td>
                              {r.status === 'importado' && <span className="fis-tag fis-tag--ok">Importado</span>}
                              {r.status === 'ignorado' && <span className="fis-tag fis-tag--info">Ignorado</span>}
                              {r.status === 'sem_declaracao' && <span className="fis-tag">Sem PA</span>}
                              {r.status === 'sem_receita' && <span className="fis-tag">Sem receita</span>}
                              {r.status === 'erro' && (
                                <span className="fis-tag" style={{ color: 'var(--error)' }}>
                                  Erro
                                </span>
                              )}
                            </td>
                            <td>{r.valor != null ? formatMoeda(r.valor) : '—'}</td>
                            <td style={{ fontSize: 11 }}>{r.motivo || r.fonte || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="fat-preview-actions" style={{ marginTop: 16 }}>
                    <button type="button" className="fis-btn" onClick={fecharPgdasModal}>
                      Fechar
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </FiscalModulePage>
    </>
  );

  if (embedded) {
    return <div className="fat-page fat-page--hub">{pageInner}</div>;
  }

  return pageInner;
}
