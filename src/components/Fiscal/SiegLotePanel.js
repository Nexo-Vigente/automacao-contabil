'use client';

/**
 * Lote SIEG.
 * A fila roda no SERVIDOR (sieg-lote.service): uma empresa depois da outra, com
 * ou sem esta tela aberta, e retoma sozinha depois de um reinício do backend.
 * Este painel só mostra o estado do servidor, inicia, para e consulta sessões.
 * Lista = sempre todas as empresas; fila = só as marcadas.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import { notificarToast } from '@/components/Toast/Toast';
import { LogSieg, linhasLogComFim, pedidoDasDivergencias, linhaLogCorrecao, BarraSalvamentoSieg } from '@/components/Fiscal/SiegImportModal';
import { limparSiegLoteSessao, slugTenantSiegLote } from '@/lib/siegLoteSessao';
import { loteSiegAtivo, publicarSiegLote, ultimoSiegLote } from '@/lib/siegLoteServidor';
import contabilService from '@/services/contabilService';

const TIPOS = [
  { id: 1, label: 'NF-e' },
  { id: 4, label: 'NFC-e' },
  { id: 3, label: 'NFS-e' },
  { id: 2, label: 'CT-e' },
  { id: 5, label: 'CF-e' },
];

/**
 * CT-e é o único fora do padrão (não entra no faturamento). CF-e (SAT):
 * antes o preview contava CF-e do Cofre e o lote nunca pedia o tipo.
 */
const TIPOS_PADRAO = [1, 4, 3, 5];

/** Só atualiza a tela — o lote anda no servidor. */
const POLL_MS = 2000;

function primeiroDiaMes(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function ultimoDiaMes(d) {
  const u = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${u.getFullYear()}-${String(u.getMonth() + 1).padStart(2, '0')}-${String(u.getDate()).padStart(2, '0')}`;
}

function brData(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function periodoMesPassado(hoje) {
  const ant = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  return { inicio: primeiroDiaMes(ant), fim: ultimoDiaMes(ant) };
}

function periodoMesAtual(hoje) {
  return { inicio: primeiroDiaMes(hoje), fim: ultimoDiaMes(hoje) };
}

function periodoRbt12(hoje) {
  const fimRef = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
  const iniRef = new Date(hoje.getFullYear(), hoje.getMonth() - 12, 1);
  return { inicio: primeiroDiaMes(iniRef), fim: ultimoDiaMes(fimRef) };
}

function numPasta(e) {
  const n = String(e?.numero_empresa ?? '').trim();
  return n || '—';
}

function nomeEmpresa(e) {
  return e?.nome_fantasia || e?.razao_social || e?.nome || `Empresa #${e?.id}`;
}

function fmtTempo(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

const COB_PLACEHOLDER = {
  total: 12, buscado: '…', buscadoTxt: '…',
  rotulos: { buscado: [], naoBuscado: [] },
};

function cobDaEmpresa(mapa, empId, loading) {
  if (!mapa || typeof mapa !== 'object') {
    return loading ? COB_PLACEHOLDER : {
      total: 12, buscado: 0, buscadoTxt: '0/12',
      rotulos: { buscado: [], naoBuscado: [] },
    };
  }
  return mapa[String(empId)] || mapa[empId] || (loading ? COB_PLACEHOLDER : {
    total: 12, buscado: 0, buscadoTxt: '0/12',
    rotulos: { buscado: [], naoBuscado: [] },
  });
}

function titleCoberturaBuscado(cob) {
  if (cob.buscado === '…' || cob.buscado == null) return 'Cofre RBT12: carregando…';
  const ok = Array.isArray(cob.rotulos?.buscado) ? cob.rotulos.buscado : [];
  const falta = Array.isArray(cob.rotulos?.naoBuscado) ? cob.rotulos.naoBuscado : [];
  if (Number(cob.buscado) >= (cob.total || 12)) {
    return `Cofre RBT12 · ${cob.buscadoTxt} lidos\n${ok.join('\n')}`;
  }
  if (!Number(cob.buscado)) {
    return falta.length
      ? `Cofre RBT12 · ainda não lido\nFalta:\n${falta.join('\n')}`
      : 'Cofre RBT12 · ainda não lido';
  }
  return `Cofre RBT12 · ${cob.buscadoTxt} lidos\nLidos:\n${ok.join('\n')}\n\nFalta:\n${falta.join('\n')}`;
}

function statusTerminal(st) {
  return st === 'ok' || st === 'erro' || st === 'pausada' || st === 'interrompida';
}

function idsComErroNosResultados(resultados, idsPermitidos = null) {
  const permitidos = idsPermitidos instanceof Set ? idsPermitidos : null;
  return Object.entries(resultados || {})
    .filter(([id, resultado]) => resultado?.status === 'erro' && (!permitidos || permitidos.has(String(id))))
    .map(([id]) => String(id));
}

function resumoFinalLote(fila, buscarResultado) {
  const totais = {
    salvas: 0, duplicadas: 0, erros: 0,
    servico: 0, comercio: 0, tomadas: 0, canceladas: 0,
  };
  let temFamilias = false;
  for (const emp of fila || []) {
    const r = buscarResultado(emp.id) || {};
    const resumo = r.resumo || {};
    const valores = resumo.valores || {};
    totais.salvas += Number(r.entraram ?? resumo.salvos) || 0;
    totais.duplicadas += Number(r.jaExistiam ?? resumo.duplicadas) || 0;
    totais.erros += Number(r.erros ?? resumo.falhas) || 0;
    if (valores.servico || valores.comercio) temFamilias = true;
    totais.servico += Number(valores.servico?.qtd) || 0;
    totais.comercio += Number(valores.comercio?.qtd) || 0;
    totais.tomadas += Number(valores.tomadas?.qtd) || 0;
    totais.canceladas += Number(valores.canceladas?.qtd) || 0;
  }
  const partes = [`${totais.salvas} nova${totais.salvas === 1 ? '' : 's'} salva${totais.salvas === 1 ? '' : 's'}`];
  if (temFamilias) {
    partes.push(`Serviço: ${totais.servico}`, `Comércio: ${totais.comercio}`);
    if (totais.tomadas > 0) partes.push(`Tomadas: ${totais.tomadas}`);
    if (totais.canceladas > 0) partes.push(`Canceladas: ${totais.canceladas}`);
  }
  partes.push(`${totais.duplicadas} já existia${totais.duplicadas === 1 ? '' : 'm'}`, `${totais.erros} erro${totais.erros === 1 ? '' : 's'}`);
  return partes.join(' · ');
}

async function carregarEmpresasLote() {
  try {
    const quadro = await contabilService.getQuadro();
    const cols = Array.isArray(quadro) ? quadro : [];
    const byId = new Map();
    for (const col of cols) {
      for (const c of (col.cartoes || [])) {
        if (!c.empresa_id) continue;
        const key = String(c.empresa_id);
        if (byId.has(key)) continue;
        byId.set(key, {
          id: c.empresa_id,
          numero_empresa: c.numero_empresa ?? null,
          razao_social: c.razao_social,
          nome_fantasia: c.nome_fantasia,
          status: c.status || c.situacao,
          regime_tributario: c.regime_tributario,
        });
      }
    }
    if (byId.size) return [...byId.values()];
  } catch {
    /* fallback */
  }
  const lista = await contabilService.getEmpresas();
  const arr = Array.isArray(lista) ? lista : (lista?.empresas || []);
  return arr.map((e) => ({
    id: e.id,
    numero_empresa: e.numero_empresa ?? null,
    razao_social: e.razao_social,
    nome_fantasia: e.nome_fantasia,
    status: e.status || e.situacao,
    regime_tributario: e.regime_tributario,
  }));
}

/** Notas e eventos que ficaram na Revisão XML em vez de travar o pacote. */
function qtdPendenciasSieg(resumo) {
  const p = resumo?.pendencia;
  return (p?.notas?.length || 0) + (p?.erros?.length || 0);
}

function pillStatus(st, { naFila, pendencias = 0 } = {}) {
  if (st === 'baixando') return { cls: 'fatsieg-pill--ativo', label: 'Baixando…' };
  if (st === 'ok' && pendencias > 0) return { cls: 'fatsieg-pill--aviso', label: `Concluída · ${pendencias} pendência${pendencias === 1 ? '' : 's'}` };
  if (st === 'ok') return { cls: 'fatsieg-pill--ok', label: 'Concluída' };
  if (st === 'erro') return { cls: 'fatsieg-pill--erro', label: 'Erro' };
  if (st === 'pausada') return { cls: 'fatsieg-pill--aviso', label: 'Parada' };
  if (st === 'interrompida') return { cls: 'fatsieg-pill--aviso', label: 'Interrompida' };
  if (!naFila) return { cls: 'fatsieg-pill--neutro', label: '—' };
  return { cls: 'fatsieg-pill--neutro', label: 'Na fila' };
}

/** Estado da tela a partir do status do lote no servidor. */
function estadoDaTela(lote) {
  if (!lote) return 'idle';
  if (lote.status === 'rodando') return 'rodando';
  if (lote.status === 'parando') return 'pausando';
  if (lote.status === 'parado') return 'idle';
  return 'concluido';
}

const ROTULO_STATUS_LOTE = {
  rodando: 'em andamento', parando: 'parando', concluido: 'concluído', parado: 'parado', erro: 'erro',
};

function rotuloLoteHistorico(item) {
  const quando = item.iniciadoEm
    ? new Date(item.iniciadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '';
  const p = item.pedido || {};
  const periodo = p.inicio && p.fim ? `${brData(p.inicio)} → ${brData(p.fim)}` : 'sem período';
  const feitos = Object.values(item.resultados || {}).filter((r) => statusTerminal(r?.status)).length;
  return `${quando} · ${periodo} · ${feitos}/${item.total} · ${ROTULO_STATUS_LOTE[item.status] || item.status}`;
}

function mensagemFimLote(lote, buscarResultado) {
  if (lote.status === 'parado') {
    return 'Lote parado. As empresas que ainda não tinham começado não foram importadas — marque e inicie um novo lote para elas.';
  }
  if (lote.status === 'erro') return lote.mensagem || 'O lote parou por uma falha no servidor.';
  const fila = (lote.filaIds || []).map((id) => ({ id }));
  const comErro = fila.some((e) => {
    const st = buscarResultado(e.id)?.status;
    return st === 'erro' || st === 'interrompida';
  });
  return comErro
    ? 'Lote finalizado com erro. Confira o detalhe abaixo.'
    : `Lote concluído: ${resumoFinalLote(fila, buscarResultado)}.`;
}

export default function SiegLotePanel({ onImportado }) {
  const slug = useMemo(() => slugTenantSiegLote(), []);
  const hoje = useMemo(() => new Date(), []);
  const mesPassado = useMemo(() => periodoMesPassado(hoje), [hoje]);
  const [inicio, setInicio] = useState(mesPassado.inicio);
  const [fim, setFim] = useState(mesPassado.fim);
  const [tipos, setTipos] = useState(TIPOS_PADRAO);
  const [sentidos, setSentidos] = useState(['saida', 'entrada']);
  const [eventos, setEventos] = useState(true);
  const [aviso, setAviso] = useState('');
  const [empresas, setEmpresas] = useState([]);
  const [loadingEmp, setLoadingEmp] = useState(true);

  /** Lote como o servidor devolveu — a tela só mostra isto. */
  const [lote, setLote] = useState(null);
  /** Relógio do servidor − relógio local: tempos contam pelo início gravado no servidor. */
  const [offsetMs, setOffsetMs] = useState(0);
  const [tick, setTick] = useState(0);
  const [detalheId, setDetalheId] = useState(null);
  /** IDs marcados p/ o próximo lote — default nenhuma. */
  const [selecionadas, setSelecionadas] = useState(() => new Set());
  /** Lotes anteriores guardados no servidor — só consulta. */
  const [arquivoSessoes, setArquivoSessoes] = useState([]);
  const [menuArquivoAberto, setMenuArquivoAberto] = useState(false);
  /** Empresa cujo log está sendo buscado. */
  const [logCarregandoId, setLogCarregandoId] = useState(null);
  /** Log reconstruído de sieg_audit_passo quando o lote não guardou linhas. */
  const [logAuditoria, setLogAuditoria] = useState({});
  /** Requisição em voo: iniciando | parando | corrigindo. */
  const [acao, setAcao] = useState(null);
  /** Meses do Cofre RBT12 já lidos (auditoria SIEG). */
  const [coberturaRbt, setCoberturaRbt] = useState({});
  const [coberturaJanela, setCoberturaJanela] = useState(null);
  const [coberturaLoading, setCoberturaLoading] = useState(false);

  const loteRef = useRef(null);
  const detalheRef = useRef(null);
  detalheRef.current = detalheId;
  const onImportadoRef = useRef(onImportado);
  onImportadoRef.current = onImportado;

  const loteEstado = estadoDaTela(lote);
  const filaIds = useMemo(
    () => (lote && lote.status !== 'parado' ? (lote.filaIds || []).map(String) : []),
    [lote],
  );

  async function carregarCoberturaRbt12() {
    setCoberturaLoading(true);
    try {
      const data = await contabilService.getCoberturaRbt12Lote();
      setCoberturaRbt(data?.porEmpresa && typeof data.porEmpresa === 'object' ? data.porEmpresa : {});
      setCoberturaJanela(data?.janela || null);
    } catch {
      /* coluna informativa — lote segue sem ela */
    } finally {
      setCoberturaLoading(false);
    }
  }

  async function refreshArquivoSessoes() {
    try {
      const { lotes } = await contabilService.listarSiegLotes();
      setArquivoSessoes((lotes || []).map((item) => ({
        id: item.id,
        label: rotuloLoteHistorico(item),
        sessao: { resultados: item.resultados || {}, pedido: item.pedido || null },
      })));
    } catch {
      /* menu informativo */
    }
  }

  function aplicarPedido(pedido) {
    if (!pedido) return;
    if (pedido.inicio) setInicio(pedido.inicio);
    if (pedido.fim) setFim(pedido.fim);
    if (Array.isArray(pedido.tipos) && pedido.tipos.length) setTipos(pedido.tipos.map(Number));
    if (Array.isArray(pedido.sentidos) && pedido.sentidos.length) setSentidos([...pedido.sentidos]);
    if (typeof pedido.eventos === 'boolean') setEventos(pedido.eventos);
  }

  /**
   * Aplica o estado do servidor. Com `anunciar`, compara com o anterior para
   * atualizar o faturamento/cobertura quando uma empresa termina e avisar o fim.
   */
  function aplicarLote(novo, { anunciar = true } = {}) {
    const anterior = loteRef.current;
    loteRef.current = novo || null;
    setLote(novo || null);
    if (novo?.agora) setOffsetMs(novo.agora - Date.now());
    if (loteSiegAtivo(novo) || !novo || ultimoSiegLote()?.id === novo.id) publicarSiegLote(novo || null);
    if (!anunciar || !anterior || !novo || anterior.id !== novo.id) return;
    let terminouAlguma = false;
    for (const [id, r] of Object.entries(novo.resultados || {})) {
      if (statusTerminal(r?.status) && !statusTerminal(anterior.resultados?.[id]?.status)) {
        terminouAlguma = true;
        onImportadoRef.current?.(r.resumo || r);
      }
    }
    if (terminouAlguma) queueMicrotask(() => { carregarCoberturaRbt12(); });
    if (loteSiegAtivo(anterior) && !loteSiegAtivo(novo)) {
      const res = novo.resultados || {};
      setAviso(mensagemFimLote(novo, (id) => res[String(id)]));
      refreshArquivoSessoes();
    }
  }

  async function buscarLote(id, detalhe = []) {
    const { lote: novo } = await contabilService.getSiegLote(id, { detalhe });
    return novo;
  }

  useEffect(() => {
    let vivo = true;
    setLoadingEmp(true);
    carregarEmpresasLote()
      .then((list) => { if (vivo) setEmpresas(list); })
      .catch(() => { if (vivo) setEmpresas([]); })
      .finally(() => { if (vivo) setLoadingEmp(false); });
    return () => { vivo = false; };
  }, []);

  useEffect(() => {
    carregarCoberturaRbt12();
  }, []);

  // Abrir a tela = ler o lote do servidor (o ativo ou o último). Sessão antiga do
  // navegador (fila no front) não manda mais em nada.
  useEffect(() => {
    let vivo = true;
    limparSiegLoteSessao(slug);
    refreshArquivoSessoes();
    contabilService.getSiegLoteAtual()
      .then(({ lote: atual }) => {
        if (!vivo || !atual) return;
        aplicarLote(atual, { anunciar: false });
        aplicarPedido(atual.pedido);
        if (loteSiegAtivo(atual)) {
          setSelecionadas(new Set((atual.filaIds || []).map(String)));
          setAviso(atual.status === 'parando'
            ? 'Parando… o servidor termina o bloco SIEG em curso e encerra o lote.'
            : 'Lote em andamento no servidor — ele continua mesmo com esta tela fechada.');
        }
      })
      .catch(() => { /* sem lote ou sem tabela — painel idle */ });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só no mount
  }, [slug]);

  // Lote ativo: a tela pergunta ao servidor a cada 2 s. Isto só atualiza a
  // tela — quem anda a fila é o backend, com ou sem esta aba aberta.
  const loteIdAtivo = loteSiegAtivo(lote) ? lote.id : null;
  useEffect(() => {
    if (!loteIdAtivo) return undefined;
    let vivo = true;
    let ocupado = false;
    const atualizar = async () => {
      if (ocupado) return;
      ocupado = true;
      try {
        const det = detalheRef.current != null ? [String(detalheRef.current)] : [];
        const novo = await buscarLote(loteIdAtivo, det);
        if (vivo && novo) aplicarLote(novo);
      } catch {
        /* rede/401 — tenta no próximo ciclo */
      } finally {
        ocupado = false;
      }
    };
    const id = setInterval(atualizar, POLL_MS);
    const aoVoltar = () => { if (document.visibilityState === 'visible') atualizar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      vivo = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', aoVoltar);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- aplicarLote lê refs
  }, [loteIdAtivo]);

  useEffect(() => {
    if (!menuArquivoAberto) return undefined;
    const fechar = () => setMenuArquivoAberto(false);
    const t = setTimeout(() => {
      window.addEventListener('click', fechar);
    }, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener('click', fechar);
    };
  }, [menuArquivoAberto]);

  useEffect(() => {
    if (loteEstado !== 'rodando' && loteEstado !== 'pausando') return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [loteEstado]);

  const linhas = empresas;

  /** Resultados como a tabela mostra: tempo da empresa em curso conta pelo relógio do servidor. */
  const resultados = useMemo(() => {
    void tick;
    const out = {};
    const agora = Date.now() + offsetMs;
    for (const [id, r] of Object.entries(lote?.resultados || {})) {
      const viva = r?.status === 'baixando' && r.iniciadoEm;
      const audit = logAuditoria[id];
      out[id] = {
        ...r,
        tempoMs: viva ? Math.max(0, agora - r.iniciadoEm) : r.tempoMs,
        linhas: Array.isArray(r.linhas) && r.linhas.length ? r.linhas : (audit?.linhas || []),
        resumo: audit?.resumo ? { ...(r.resumo || {}), ...audit.resumo } : r.resumo,
      };
    }
    return out;
  }, [lote, tick, offsetMs, logAuditoria]);

  const atalhoMesPassado = inicio === mesPassado.inicio && fim === mesPassado.fim;
  const atalhoMesAtual = (() => {
    const p = periodoMesAtual(hoje);
    return inicio === p.inicio && fim === p.fim;
  })();
  const atalhoRbt = (() => {
    const p = periodoRbt12(hoje);
    return inicio === p.inicio && fim === p.fim;
  })();

  const pedidoTravado = loteEstado === 'rodando' || loteEstado === 'pausando';
  const podeIniciar = tipos.length && sentidos.length && inicio && fim && linhas.length
    && (loteEstado === 'idle' || loteEstado === 'concluido') && !acao;
  const podeParar = loteEstado === 'rodando' && !acao;

  const progresso = useMemo(() => {
    void tick;
    const ids = (lote?.filaIds || []).map(String);
    const total = ids.length;
    const feitos = ids.filter((id) => statusTerminal(resultados[id]?.status)).length;
    const pct = total > 0 ? Math.min(100, Math.round((feitos / total) * 100)) : 0;
    const fimMs = lote?.concluidoEm || (Date.now() + offsetMs);
    const decorridoMs = lote?.iniciadoEm ? Math.max(0, fimMs - lote.iniciadoEm) : 0;
    const restam = Math.max(0, total - feitos);
    let restaMs = null;
    if (feitos > 0 && restam > 0 && decorridoMs > 0) {
      restaMs = (decorridoMs / feitos) * restam;
    }
    return { total, feitos, pct, decorridoMs, restaMs };
  }, [lote, resultados, tick, offsetMs]);

  function fmtDuracao(ms) {
    const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}min`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm ? `${h}h ${rm}min` : `${h}h`;
  }

  function nomeNoLote(id) {
    const emp = empresas.find((e) => String(e.id) === String(id));
    return emp ? nomeEmpresa(emp) : (lote?.nomes?.[String(id)] || `Empresa #${id}`);
  }

  function rotuloProgresso() {
    const { total, feitos, decorridoMs, restaMs } = progresso;
    if (loteEstado === 'idle') {
      if (loadingEmp) return 'Carregando empresas…';
      if (!linhas.length) return 'Nenhuma empresa no quadro';
      const nSel = linhas.filter((e) => selecionadas.has(String(e.id))).length;
      return `Pronto · ${nSel} selecionada(s) de ${linhas.length}`;
    }
    if (loteEstado === 'pausando') {
      return `Parando… • ${feitos}/${total} • decorrido ${fmtDuracao(decorridoMs)}`;
    }
    if (loteEstado === 'concluido') {
      const terminouComErro = Object.values(resultados || {}).some((r) => r?.status === 'erro' || r?.status === 'interrompida');
      return `${terminouComErro ? 'Finalizado com erro' : 'Concluído'} • ${feitos}/${total} • decorrido ${fmtDuracao(decorridoMs)}`;
    }
    const atual = lote?.empresaAtualId ? ` • agora: ${nomeNoLote(lote.empresaAtualId)}` : '';
    const resta = restaMs != null ? ` • resta ~${fmtDuracao(restaMs)}` : '';
    return `Em andamento • ${feitos}/${total} • decorrido ${fmtDuracao(decorridoMs)}${resta}${atual}`;
  }

  function aplicarPeriodo(p) {
    if (pedidoTravado) return;
    setInicio(p.inicio);
    setFim(p.fim);
    setAviso('');
  }

  function alternarTipo(id) {
    if (pedidoTravado || id === 2) return;
    setTipos((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }

  function getRes(id) {
    return resultados[id] ?? resultados[String(id)];
  }

  async function iniciar() {
    if (!podeIniciar) return;
    const fila = linhas.filter((e) => selecionadas.has(String(e.id)));
    if (!fila.length) {
      setAviso('Selecione ao menos uma empresa para iniciar o lote.');
      return;
    }
    setAcao('iniciando');
    setAviso('');
    try {
      const { lote: novo } = await contabilService.iniciarSiegLote({
        empresaIds: fila.map((e) => e.id),
        pedido: { inicio, fim, tipos: [...tipos], sentidos: [...sentidos], eventos },
      });
      setDetalheId(null);
      setLogAuditoria({});
      aplicarLote(novo, { anunciar: false });
      setSelecionadas(new Set((novo.filaIds || []).map(String)));
      setAviso('Lote em andamento no servidor — ele continua mesmo com esta tela fechada.');
      notificarToast(`SIEG Lote iniciado: ${fila.length} empresa${fila.length === 1 ? '' : 's'}. Pode navegar pela plataforma.`, 'sucesso');
      refreshArquivoSessoes();
    } catch (e) {
      setAviso(e?.message || 'Não foi possível iniciar o lote.');
      notificarToast(e?.message || 'Não foi possível iniciar o lote.', 'erro');
      if (e?.status === 409) {
        try {
          const { lote: atual } = await contabilService.getSiegLoteAtual();
          if (atual) aplicarLote(atual, { anunciar: false });
        } catch { /* mantém o aviso */ }
      }
    } finally {
      setAcao(null);
    }
  }

  /** Parar = pedido ao servidor; ele termina o bloco SIEG em curso e encerra a fila. */
  async function parar() {
    if (!lote || !podeParar) return;
    setAcao('parando');
    try {
      const { lote: novo } = await contabilService.pararSiegLote(lote.id);
      aplicarLote(novo);
      setAviso('Parando… o servidor termina o bloco SIEG em curso e encerra o lote. Pode sair desta tela.');
      notificarToast('Parada solicitada. O lote para após o bloco SIEG atual.', 'sucesso');
    } catch (e) {
      notificarToast(e?.message || 'Não foi possível parar o lote.', 'erro');
    } finally {
      setAcao(null);
    }
  }

  /**
   * Mesmo botão do unitário, no log expandido do lote: o servidor reabre
   * este lote só para a empresa e o período que faltaram.
   */
  async function reimportarOQueFaltouEmpresa(emp, divergenciasAlvo) {
    setAviso('');
    if (!lote) return;
    if (loteSiegAtivo(lote)) {
      setAviso('Espere o lote parar ou terminar para reimportar o que faltou nesta empresa.');
      return;
    }
    const atual = getRes(emp.id);
    const divs = Array.isArray(divergenciasAlvo) && divergenciasAlvo.length
      ? divergenciasAlvo
      : (atual?.resumo?.divergencias || []);
    const pedidoFatia = pedidoDasDivergencias(divs);
    if (!pedidoFatia) {
      setAviso('Não consegui montar o período da divergência desta empresa.');
      return;
    }
    const pedLote = lote.pedido || {};
    const pedido = {
      ...pedidoFatia,
      eventos: pedLote.eventos !== false ? (eventos !== false) : false,
    };
    const raw = Array.isArray(atual?.linhas) ? atual.linhas : [];
    const comFim = linhasLogComFim(raw, atual?.jobEstado, atual?.resumo || atual);
    const base = [
      ...comFim.filter((l) => String(l?.chave || '') !== '__fim'),
      linhaLogCorrecao(pedido),
    ];
    setDetalheId(emp.id);
    setAcao('corrigindo');
    try {
      const { lote: novo } = await contabilService.corrigirSiegLote(lote.id, {
        empresaId: emp.id, pedido, linhasBase: base,
      });
      setLogAuditoria((cur) => {
        const { [String(emp.id)]: _fora, ...resto } = cur;
        return resto;
      });
      aplicarLote(novo, { anunciar: false });
    } catch (e) {
      setAviso(e?.message || 'Falha ao reimportar o que faltou.');
    } finally {
      setAcao(null);
    }
  }

  /** Limpa o painel para montar um lote novo (o anterior continua em Sessões). */
  function iniciarNovaSessaoArquivando() {
    setMenuArquivoAberto(false);
    if (loteSiegAtivo(lote)) {
      setAviso('Pare o lote atual antes de começar outro.');
      return;
    }
    loteRef.current = null;
    setLote(null);
    setDetalheId(null);
    setLogAuditoria({});
    setAviso(lote
      ? 'O lote anterior continua em Sessões. Configure e inicie um novo lote.'
      : 'Painel liberado. Configure o período e inicie um novo lote.');
  }

  /** Consulta um lote anterior — não retoma. */
  async function verSessaoArquivada(id) {
    setMenuArquivoAberto(false);
    if (loteSiegAtivo(lote)) {
      setAviso('Pare o lote atual antes de consultar outra sessão.');
      return;
    }
    try {
      const novo = await buscarLote(id);
      if (!novo) throw new Error('Sessão não encontrada.');
      setDetalheId(null);
      setLogAuditoria({});
      aplicarLote(novo, { anunciar: false });
      aplicarPedido(novo.pedido);
      setSelecionadas(new Set((novo.filaIds || []).map(String)));
      const item = arquivoSessoes.find((it) => String(it.id) === String(id));
      setAviso(`Histórico: ${item?.label || `lote ${id}`}. Só consulta — marque empresas e Iniciar lote para um novo.`);
    } catch (e) {
      setAviso(e?.message || 'Sessão não encontrada.');
    }
  }

  async function excluirSessaoArquivada(id, e) {
    e?.stopPropagation?.();
    try {
      await contabilService.excluirSiegLote(id);
      if (lote && String(lote.id) === String(id)) {
        loteRef.current = null;
        setLote(null);
      }
      refreshArquivoSessoes();
    } catch (err) {
      notificarToast(err?.message || 'Não foi possível remover a sessão.', 'erro');
    }
  }

  /** Sempre a lista completa — a fila do lote é só as marcadas. */
  const listaTabela = linhas;

  const checkTravado = loteEstado === 'rodando' || loteEstado === 'pausando';
  const idsVisiveis = listaTabela.map((e) => String(e.id));
  // Enquanto o lote corre, checks = fila.
  const checkSet = useMemo(() => {
    if (checkTravado && filaIds.length) return new Set(filaIds.map(String));
    return new Set([...selecionadas].map(String));
  }, [checkTravado, filaIds, selecionadas]);
  const todasMarcadas = idsVisiveis.length > 0 && idsVisiveis.every((id) => checkSet.has(id));
  const algumasMarcadas = idsVisiveis.some((id) => checkSet.has(id));
  const nSelecionadas = checkSet.size;
  const filaIdSet = useMemo(() => new Set((filaIds || []).map(String)), [filaIds]);

  const origemErrosSelecionaveis = useMemo(() => {
    const idsPermitidos = new Set(linhas.map((empresa) => String(empresa.id)));
    const atuais = idsComErroNosResultados(resultados, idsPermitidos);
    if (atuais.length) return { ids: atuais, pedido: lote?.pedido || null, origem: 'resultado atual' };
    for (const item of arquivoSessoes) {
      const sessao = item?.sessao;
      const ids = idsComErroNosResultados(sessao?.resultados, idsPermitidos);
      if (ids.length) return { ids, pedido: sessao?.pedido || null, origem: 'última sessão com erro' };
    }
    return { ids: [], pedido: null, origem: null };
  }, [linhas, resultados, arquivoSessoes, lote]);

  function selecionarEmpresasComErro() {
    if (checkTravado) return;
    const { ids, pedido, origem } = origemErrosSelecionaveis;
    if (!ids.length) {
      setAviso('Nenhuma empresa com erro foi encontrada no resultado atual ou nas sessões salvas.');
      return;
    }
    aplicarPedido(pedido);
    setSelecionadas(new Set(ids));
    setDetalheId(null);
    setAviso(`${ids.length} empresa${ids.length === 1 ? '' : 's'} com erro selecionada${ids.length === 1 ? '' : 's'} da ${origem}. Confira o período e clique em Iniciar lote.`);
  }

  function toggleSelecionada(id, e) {
    e?.stopPropagation?.();
    if (checkTravado) return;
    const key = String(id);
    setSelecionadas((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setAviso('');
  }

  function toggleTodasSelecionadas(e) {
    e?.stopPropagation?.();
    if (checkTravado) return;
    if (todasMarcadas) {
      setSelecionadas(new Set());
    } else {
      setSelecionadas(new Set(idsVisiveis));
    }
    setAviso('');
  }

  function linhasDoDetalhe(empId) {
    const r = resultados[empId] || resultados[String(empId)];
    if (!r) return { linhas: [], rodando: false, vazio: 'Ainda na fila — o log aparece quando esta empresa começar.' };
    const raw = Array.isArray(r.linhas) ? r.linhas : [];
    const rodando = r.status === 'baixando';
    const carregando = String(logCarregandoId) === String(empId);
    if (r.status === 'aguardando') {
      return { linhas: [], rodando: false, vazio: 'Ainda na fila — o log aparece quando esta empresa começar.' };
    }
    if (r.status === 'interrompida') {
      return {
        linhas: raw.length ? raw : [{
          chave: '__interrompido',
          tipo: 'aviso',
          rotulo: 'Interrompida',
          texto: r.erroMsg || 'Importação interrompida.',
        }],
        rodando: false,
        vazio: null,
      };
    }
    if (rodando) {
      return {
        linhas: raw,
        rodando: true,
        vazio: raw.length ? null : 'Aguardando a SIEG responder…',
      };
    }
    if (carregando && !raw.length) {
      return { linhas: [], rodando: false, vazio: 'Carregando log…' };
    }
    const fimLog = linhasLogComFim(raw, r.jobEstado, r.resumo || r);
    return {
      linhas: fimLog,
      rodando: false,
      vazio: fimLog.length ? null : (r.erroMsg || 'Sem linhas de log para esta empresa.'),
    };
  }

  /** Log completo de uma empresa: do lote no servidor; sem linhas gravadas, da auditoria. */
  async function carregarLogEmpresa(empId) {
    const r = getRes(empId);
    if (!r || !lote) return;
    if (r.status === 'aguardando') return;
    if (Array.isArray(r.linhas) && r.linhas.length > 0 && r.status !== 'baixando') return;
    if (String(logCarregandoId) === String(empId)) return;
    setLogCarregandoId(empId);
    try {
      if (r.temLinhas || r.status === 'baixando') {
        const novo = await buscarLote(lote.id, [String(empId)]);
        if (novo && String(loteRef.current?.id) === String(novo.id)) aplicarLote(novo);
        return;
      }
      // Nunca o job mais recente da empresa: pode ser de outra competência.
      const jobId = r.jobId || null;
      if (!jobId) {
        setLogAuditoria((cur) => ({
          ...cur,
          [String(empId)]: { linhas: [{
            chave: '__sem_audit', tipo: 'info', rotulo: 'Detalhe',
            texto: 'O detalhe técnico desta execução não foi preservado. Os contadores da linha continuam sendo os do lote.',
          }] },
        }));
        return;
      }
      const det = await contabilService.auditoriaSieg(empId, { jobId, limite: 2000 });
      const linhasAudit = Array.isArray(det?.tela?.linhas) ? det.tela.linhas : [];
      setLogAuditoria((cur) => ({
        ...cur,
        [String(empId)]: {
          linhas: linhasAudit.length ? linhasAudit : [{
            chave: '__audit_vazia', tipo: 'aviso', rotulo: 'Log',
            texto: `Auditoria ${jobId} sem linhas reconstruídas.`,
          }],
          resumo: det?.tela?.resumo && typeof det.tela.resumo === 'object' ? det.tela.resumo : null,
        },
      }));
    } catch (e) {
      setLogAuditoria((cur) => ({
        ...cur,
        [String(empId)]: { linhas: [{
          chave: '__audit_erro', tipo: 'erro', rotulo: 'Log',
          texto: e?.message || 'Falha ao carregar o log desta empresa.',
        }] },
      }));
    } finally {
      setLogCarregandoId((cur) => (String(cur) === String(empId) ? null : cur));
    }
  }

  function toggleDetalhe(empId) {
    const abrindo = String(detalheId) !== String(empId);
    setDetalheId(abrindo ? empId : null);
    if (abrindo) queueMicrotask(() => carregarLogEmpresa(empId));
  }
  const loteOcupado = loteEstado === 'rodando' || loteEstado === 'pausando';
  const podeCorrigirLote = !loteOcupado && !acao;

  return (
    <div className="fatsieg-lote">
      <div className="fatsieg-chrome fatsieg-chrome--pedido" aria-label="Pedido do lote SIEG">
        <div className="eh-l3-chips fatsieg-lote__row">
          <HubStripChipButton
            active={atalhoMesPassado}
            disabled={pedidoTravado}
            onClick={() => aplicarPeriodo(mesPassado)}
          >
            Mês passado
          </HubStripChipButton>
          <HubStripChipButton
            active={atalhoMesAtual}
            disabled={pedidoTravado}
            onClick={() => aplicarPeriodo(periodoMesAtual(hoje))}
          >
            Este mês
          </HubStripChipButton>
          <HubStripChipButton
            active={atalhoRbt}
            gold={!atalhoRbt}
            disabled={pedidoTravado}
            onClick={() => aplicarPeriodo(periodoRbt12(hoje))}
          >
            RBT12
          </HubStripChipButton>

          <input
            type="date"
            className="ui-input fatsieg-lote__date"
            value={inicio}
            disabled={pedidoTravado}
            onChange={(e) => { setInicio(e.target.value); setAviso(''); }}
            aria-label="Data inicial do lote"
          />
          <span className="fatsieg-lote__ate">até</span>
          <input
            type="date"
            className="ui-input fatsieg-lote__date"
            value={fim}
            disabled={pedidoTravado}
            onChange={(e) => { setFim(e.target.value); setAviso(''); }}
            aria-label="Data final do lote"
          />

          <span className="eh-l3-chips__sep" aria-hidden="true" />

          {TIPOS.map((t) => (
            <HubStripChipButton
              key={t.id}
              active={tipos.includes(t.id)}
              disabled={pedidoTravado || t.id === 2}
              title={t.id === 2 ? 'CT-e ainda não entra no faturamento' : undefined}
              onClick={() => alternarTipo(t.id)}
            >
              {t.label}
            </HubStripChipButton>
          ))}

          <span className="eh-l3-chips__sep" aria-hidden="true" />

          <HubStripChipButton
            active={sentidos.includes('saida')}
            disabled={pedidoTravado}
            onClick={() => setSentidos((s) => (
              s.includes('saida') ? s.filter((x) => x !== 'saida') : [...s, 'saida']
            ))}
          >
            Emitidas
          </HubStripChipButton>
          <HubStripChipButton
            active={sentidos.includes('entrada')}
            disabled={pedidoTravado}
            onClick={() => setSentidos((s) => (
              s.includes('entrada') ? s.filter((x) => x !== 'entrada') : [...s, 'entrada']
            ))}
          >
            Recebidas
          </HubStripChipButton>
          <HubStripChipButton
            active={eventos}
            disabled={pedidoTravado}
            onClick={() => setEventos(!eventos)}
          >
            Cancelamentos
          </HubStripChipButton>
        </div>
      </div>

      <div className="fatsieg-view__body fatsieg-view__body--lote">

        {aviso ? (
          <div className="sieg-alerta sieg-alerta--aviso fatsieg-lote__aviso" role="status">{aviso}</div>
        ) : null}

        <div className="fatsieg-lote__painel">
          <div className="fatsieg-lote__barra fatsieg-lote__barra--prog" aria-label="Controle e progresso do lote">
            <div className="eh-l3-chips fatsieg-lote__acoes">
              <HubStripChipButton
                gold={loteEstado === 'idle' || loteEstado === 'concluido'}
                active={loteEstado === 'idle' || loteEstado === 'concluido'}
                disabled={!podeIniciar}
                onClick={iniciar}
                title={`${brData(inicio)} até ${brData(fim)} · ${nSelecionadas} selecionada(s) de ${linhas.length}`}
              >
                {loteEstado === 'concluido' ? 'Iniciar de novo' : 'Iniciar lote'}
              </HubStripChipButton>
              <HubStripChipButton
                active={loteEstado === 'pausando'}
                disabled={!podeParar}
                onClick={parar}
                title="O servidor termina o bloco SIEG atual e encerra o lote (fica em Sessões)"
              >
                {loteEstado === 'pausando' || acao === 'parando' ? 'Parando…' : 'Parar'}
              </HubStripChipButton>
              <div className="fatsieg-lote__arquivo-wrap" onClick={(e) => e.stopPropagation()}>
                <HubStripChipButton
                  active={menuArquivoAberto}
                  onClick={() => setMenuArquivoAberto((v) => !v)}
                  title="Histórico de lotes e iniciar nova sessão"
                >
                  Sessões{arquivoSessoes.length > 0 ? ` (${arquivoSessoes.length})` : ''} ▾
                </HubStripChipButton>
                {menuArquivoAberto ? (
                  <ul className="fatsieg-lote__arquivo-menu" role="listbox" aria-label="Sessões do lote">
                    <li className="fatsieg-lote__arquivo-item fatsieg-lote__arquivo-item--nova">
                      <button
                        type="button"
                        className="fatsieg-lote__arquivo-nova"
                        disabled={loteOcupado || !lote}
                        onClick={() => iniciarNovaSessaoArquivando()}
                      >
                        Iniciar nova sessão
                      </button>
                    </li>
                    {arquivoSessoes.length > 0 ? (
                      arquivoSessoes.map((it) => (
                        <li key={it.id} className="fatsieg-lote__arquivo-item">
                          <button
                            type="button"
                            className="fatsieg-lote__arquivo-retomar"
                            onClick={() => verSessaoArquivada(it.id)}
                            title="Ver onde parou (não retoma)"
                          >
                            {it.label}
                          </button>
                          <button
                            type="button"
                            className="fatsieg-lote__arquivo-excluir"
                            title="Remover do histórico"
                            aria-label="Remover sessão arquivada"
                            onClick={(e) => excluirSessaoArquivada(it.id, e)}
                          >
                            ×
                          </button>
                        </li>
                      ))
                    ) : (
                      <li className="fatsieg-lote__arquivo-vazio" role="presentation">
                        Nenhuma sessão no histórico
                      </li>
                    )}
                  </ul>
                ) : null}
              </div>
              <HubStripChipButton
                active={origemErrosSelecionaveis.ids.length > 0}
                disabled={checkTravado || origemErrosSelecionaveis.ids.length === 0}
                onClick={selecionarEmpresasComErro}
                title="Marca somente as empresas com erro da última execução disponível; não inicia automaticamente"
              >
                Selecionar erros{origemErrosSelecionaveis.ids.length > 0 ? ` (${origemErrosSelecionaveis.ids.length})` : ''}
              </HubStripChipButton>
            </div>

            <span className="eh-l3-chips__sep" aria-hidden="true" />

            <div className="fatsieg-lote__prog">
              <p className="fatsieg-lote__prog-label">{rotuloProgresso()}</p>
              <div
                className="fatsieg-lote__prog-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progresso.pct}
              >
                <div
                  className={`fatsieg-lote__prog-fill${loteEstado === 'rodando' && progresso.feitos === 0 ? ' fatsieg-lote__prog-fill--pulse' : ''}`}
                  style={{ width: `${loteEstado === 'idle' ? 0 : progresso.pct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="fatsieg-lote__tabela-wrap ui-scroll-y">
            <table className="fatsieg-lote__tabela">
              <thead>
                <tr>
                  <th className="fatsieg-lote__th-check" scope="col">
                    <input
                      type="checkbox"
                      className="fatsieg-lote__check"
                      checked={todasMarcadas}
                      ref={(el) => {
                        if (el) el.indeterminate = algumasMarcadas && !todasMarcadas;
                      }}
                      disabled={checkTravado || loadingEmp || !idsVisiveis.length}
                      onChange={toggleTodasSelecionadas}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={todasMarcadas ? 'Desmarcar todas as empresas' : 'Marcar todas as empresas'}
                      title={todasMarcadas ? 'Desmarcar todas' : 'Marcar todas'}
                    />
                  </th>
                  <th className="fatsieg-lote__th-num">Nº pasta</th>
                  <th>Empresa</th>
                  <th>Status</th>
                  <th>Baixadas</th>
                  <th title="Notas novas efetivamente gravadas no faturamento">Novas salvas</th>
                  <th>Já existiam</th>
                  <th>Erros</th>
                  <th>Tempo</th>
                  <th
                    className="fatsieg-lote__th-rbt"
                    title={coberturaJanela?.rotulos?.length
                      ? `Meses do Cofre RBT12 já lidos na SIEG (auditoria) · ${coberturaJanela.rotulos[0]} a ${coberturaJanela.rotulos[coberturaJanela.rotulos.length - 1]} — mesmo sem nota`
                      : 'Meses do Cofre RBT12 já lidos na SIEG (auditoria) — mesmo sem nota'}
                  >
                    Buscado
                  </th>
                </tr>
              </thead>
              <tbody>
                {loadingEmp ? (
                  <tr>
                    <td colSpan={10} className="fatsieg-lote__vazio">Carregando empresas…</td>
                  </tr>
                ) : listaTabela.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="fatsieg-lote__vazio">
                      Nenhuma empresa no quadro. Cadastre empresas para montar o lote.
                    </td>
                  </tr>
                ) : listaTabela.map((emp) => {
                  const r = resultados[emp.id] || resultados[String(emp.id)];
                  const st = r?.status || 'aguardando';
                  const naFila = filaIdSet.size === 0
                    ? false
                    : filaIdSet.has(String(emp.id));
                  const pill = pillStatus(st, {
                    naFila: naFila || (st !== 'aguardando' && !!r),
                    pendencias: qtdPendenciasSieg(r?.resumo),
                  });
                  const aberta = String(detalheId) === String(emp.id);
                  const det = aberta ? linhasDoDetalhe(emp.id) : null;
                  const marcada = checkSet.has(String(emp.id));
                  const cob = cobDaEmpresa(coberturaRbt, emp.id, coberturaLoading);
                  return (
                    <Fragment key={emp.id}>
                      <tr
                        className={[
                          st === 'baixando' ? 'fatsieg-lote__tr--ativa' : '',
                          aberta ? 'fatsieg-lote__tr--aberta' : '',
                          'fatsieg-lote__tr--clicavel',
                        ].filter(Boolean).join(' ')}
                        onClick={() => toggleDetalhe(emp.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleDetalhe(emp.id);
                          }
                        }}
                        tabIndex={0}
                        aria-expanded={aberta}
                        title="Ver log desta empresa"
                      >
                        <td className="fatsieg-lote__td-check">
                          <input
                            type="checkbox"
                            className="fatsieg-lote__check"
                            checked={marcada}
                            disabled={checkTravado}
                            onChange={(e) => toggleSelecionada(emp.id, e)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Selecionar ${nomeEmpresa(emp)}`}
                          />
                        </td>
                        <td className="fatsieg-lote__td-num">
                          <span className="fatsieg-lote__num">{numPasta(emp)}</span>
                        </td>
                        <td title={r?.erroMsg || undefined}>{nomeEmpresa(emp)}</td>
                        <td>
                          <span className={`fatsieg-pill ${pill.cls}`}>{pill.label}</span>
                        </td>
                        <td>{r?.baixadas == null ? '—' : r.baixadas}</td>
                        <td>{r?.entraram == null ? '—' : r.entraram}</td>
                        <td>{r?.jaExistiam == null ? '—' : r.jaExistiam}</td>
                        <td>{r?.erros == null ? '—' : r.erros}</td>
                        <td>{r?.tempoMs == null ? '—' : fmtTempo(r.tempoMs)}</td>
                        <td
                          className={`fatsieg-lote__td-rbt${Number(cob.buscado) >= (cob.total || 12) ? ' fatsieg-lote__td-rbt--ok' : Number(cob.buscado) > 0 ? ' fatsieg-lote__td-rbt--parcial' : ' fatsieg-lote__td-rbt--vazio'}`}
                          title={titleCoberturaBuscado(cob)}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {cob.buscadoTxt || '—'}
                        </td>
                      </tr>
                      {aberta ? (
                        <tr className="fatsieg-lote__tr-log">
                          <td colSpan={10}>
                            <div
                              className="fatsieg-lote__sublog"
                              aria-label={`Log SIEG de ${nomeEmpresa(emp)}`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {det.rodando && r?.salvamento ? (
                                <BarraSalvamentoSieg salvamento={r.salvamento} />
                              ) : null}
                              {det.vazio && !det.linhas.length ? (
                                <p className="fatsieg-lote__sublog-vazio">{det.vazio}</p>
                              ) : (
                                <LogSieg linhas={det.linhas} rodando={det.rodando} />
                              )}
                              {Array.isArray(r?.resumo?.avisos) && r.resumo.avisos.length > 0 ? (
                                <ul className="sieg-erros sieg-erros--divergencia ui-scroll-y">
                                  {r.resumo.avisos.map((aviso, i) => (
                                    <li key={`${aviso.codigo || 'aviso'}-${i}`}>
                                      {aviso.codigo || 'Aviso'}
                                      {aviso.detalhe?.motivo ? `: ${aviso.detalhe.motivo}` : ''}
                                    </li>
                                  ))}
                                </ul>
                              ) : null}
                              {(() => {
                                const divs = Array.isArray(r?.resumo?.divergencias)
                                  ? r.resumo.divergencias
                                  : [];
                                if (!divs.length || det.rodando) return null;
                                return (
                                  <div className="fatsieg-lote__sublog-acoes">
                                    <div className="sieg-erros sieg-erros--divergencia ui-scroll-y">
                                      <p style={{ margin: '0 0 8px' }}>
                                        <strong>Atenção:</strong> o Cofre indicou mais documentos do que vieram.
                                        Reimporte só o que faltou — nada do que já entrou é duplicado.
                                      </p>
                                      <ul className="sieg-divergencia-lista">
                                        {divs.slice(0, 20).map((d, i) => (
                                          <li key={i} className="sieg-divergencia-item">
                                            <span className="sieg-divergencia-item__txt">
                                              {d.tipo} · {d.sentido === 'entrada' ? 'recebidas' : 'emitidas'} ·{' '}
                                              {d.janela}: {d.baixados} de {d.esperados} documento(s).
                                            </span>
                                            <button
                                              type="button"
                                              className="ui-btn-ghost sieg-divergencia-item__btn"
                                              disabled={!podeCorrigirLote}
                                              title={!podeCorrigirLote ? 'Espere o lote parar ou terminar' : undefined}
                                              onClick={() => reimportarOQueFaltouEmpresa(emp, [d])}
                                            >
                                              Este período
                                            </button>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                    <button
                                      type="button"
                                      className="ui-btn-primary fatsieg-lote__btn-reimportar"
                                      disabled={!podeCorrigirLote}
                                      title={!podeCorrigirLote ? 'Espere o lote parar ou terminar' : undefined}
                                      onClick={() => reimportarOQueFaltouEmpresa(emp, divs)}
                                    >
                                      Reimportar o que faltou
                                    </button>
                                  </div>
                                );
                              })()}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
