'use client';

/**
 * Consultor — tela principal (chat estilo Claude Code).
 *
 * Layout: header · conversa livre · inspetor contextual de Leis ou Dados (direita).
 * Streaming via SSE. Sessões no banco (fonte da verdade) + localStorage como cache.
 * Contexto gerenciado no servidor — resumo automático estilo Claude Code.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import './Consultor.css';
import LeisPanel from './LeisPanel';
import DadosPanel from './DadosPanel';
import Transcript from './Transcript';
import ConsultorWelcome from './ConsultorWelcome';
import { getApiUrl } from '@/utils/apiUrl';
import { useAuth } from '@/contexts/AuthContext';
import { useConsultorNotify } from '@/contexts/ConsultorNotifyContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import ConversasMenu from './ConversasMenu';
import ConsumoHeader from './ConsumoHeader';
import LimiteConsultorModal from './LimiteConsultorModal';
import MicrofoneInput from './MicrofoneInput';
import * as store from './conversas-store';
import * as consultorApi from './consultor-api';
import { IconeEnviar, IconeParar, IconeLei, IconeFerramenta } from './icones';
import { criarPassoErro } from './consultor-erro';
import { criarStreamPlayback } from './stream-playback';


const MODELOS_PADRAO = [
  { id: 'gpt-5.4-mini', nome: 'GPT-5.4 Mini', rotulo: 'OpenAI - Equilibrado', rotuloCurto: 'OpenAI - Equilibrado', provedor: 'openai', provedorLabel: 'OpenAI (GPT)', avisoCredito: false, contexto: 128000, atalho: '1' },
  { id: 'gpt-5.4-nano', nome: 'GPT-5.4 Nano', rotulo: 'OpenAI - Economico', rotuloCurto: 'OpenAI - Economico', provedor: 'openai', provedorLabel: 'OpenAI (GPT)', avisoCredito: false, contexto: 400000, atalho: '2' },
];

function fmtTokens(n) {
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.', ',') + 'K';
  return String(n);
}

/** US$ com mais casas quando o valor é pequeno (custos por pergunta são baixos). */
function fmtUsd(n) {
  const v = Number(n) || 0;
  if (v === 0) return '0,00';
  return (v >= 0.01 ? v.toFixed(2) : v.toFixed(4)).replace('.', ',');
}

/** Texto da resposta de uma mensagem do assistente (pra montar o histórico).
 *  É o ÚLTIMO bloco de texto do turno (a resposta final; os anteriores são narração). */
function textoResposta(msg) {
  const textos = (msg.passos || []).filter((p) => p.tipo === 'resposta' || p.tipo === 'texto');
  return textos[textos.length - 1]?.markdown || '';
}

/** Faz o parse de um bloco SSE "event: x\ndata: {...}". */
function parseSSE(bloco) {
  let evento = 'message';
  let dados = '';
  for (const linha of bloco.split('\n')) {
    if (linha.startsWith('event:')) evento = linha.slice(6).trim();
    else if (linha.startsWith('data:')) dados += linha.slice(5).trim();
  }
  if (!dados) return null;
  try { return { evento, dado: JSON.parse(dados) }; } catch { return null; }
}

export default function Consultor() {
  const [mensagens, setMensagens] = useState([]);
  const [entrada, setEntrada] = useState('');
  const [enviando, setEnviando] = useState(false);
  const modo = 'normal';
  const [painel, setPainel] = useState(null); // null | dados | leis
  const [alvoLei, setAlvoLei] = useState(null); // {leiHint, artigo, ts} — citação clicada no chat
  const [evidenciasDados, setEvidenciasDados] = useState([]);
  const [focoDados, setFocoDados] = useState(null);
  const [conversas, setConversas] = useState([]);
  const [ativaId, setAtivaId] = useState(null);
  const [uso, setUso] = useState(null);
  const [resumosUsuario, setResumosUsuario] = useState(0);
  const [limiteModal, setLimiteModal] = useState(false);
  const [limiteUsd, setLimiteUsd] = useState(2);
  const [nomeEscritorio, setNomeEscritorio] = useState('');
  const [configConsultorPronta, setConfigConsultorPronta] = useState(false);
  const [modelosLista, setModelosLista] = useState(MODELOS_PADRAO);
  const [modeloId, setModeloId] = useState('gpt-5.4-mini');
  const [contextoMax, setContextoMax] = useState(200000);
  const [leisLargura, setLeisLargura] = useState(null); // px; null = ~50%
  const { token, loading: authLoading, logout, openLoginModal } = useAuth();
  const consultorNotify = useConsultorNotify();

  const fimRef = useRef(null);
  const listaRef = useRef(null);
  const colarFundoRef = useRef(true);
  const campoRef = useRef(null);
  const prevLenRef = useRef(0);
  const dbAtivoRef = useRef(false);
  const abortRef = useRef(null);
  const playbackRef = useRef(null);
  const mountedRef = useRef(true);
  /** Stream iniciado nesta instância montada — evita poll de localStorage sobrescrever estado vivo. */
  const streamLocalRef = useRef(false);
  const pathname = usePathname();
  const prevPathRef = useRef(pathname);

  const LIMITE_COLADO_PX = 96;

  function pertoDoFundo(el) {
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= LIMITE_COLADO_PX;
  }

  function rolarParaFim(instante) {
    if (!colarFundoRef.current) return;
    const el = listaRef.current;
    if (!el) return;
    if (instante) el.scrollTop = el.scrollHeight;
    else fimRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }

  function onScrollMensagens() {
    colarFundoRef.current = pertoDoFundo(listaRef.current);
  }

  // Rola ao fim só quando entra passo novo ou termina (não a cada token de texto)
  const ultimaAssist = mensagens.filter((m) => m.role === 'assistant').pop();
  const passosSnap = ultimaAssist?.passos?.length ?? 0;
  const textoLenSnap = ultimaAssist?.passos?.reduce(
    (n, p) => n + (p.markdown?.length || 0),
    0,
  ) ?? 0;
  const ferrSnap = ultimaAssist?.passos?.filter((p) => p.tipo === 'ferramenta').length ?? 0;
  const ferrExecSnap = ultimaAssist?.passos?.filter((p) => p.tipo === 'ferramenta' && p.saida == null).length ?? 0;
  const streamFim = ultimaAssist && !ultimaAssist.streaming && ultimaAssist.meta;

  // Fontes consultadas: guardadas para o painel da direita, que só abre quando o
  // usuário pede ("Ver" na lista de fontes ou botões Dados/Leis do topo). A resposta
  // fica sempre na conversa.
  const evidenciaDe = useCallback((ferramenta) => ({
    chave: `${ferramenta.nome}:${JSON.stringify(ferramenta.input || {})}`,
    nome: ferramenta.nome,
    input: ferramenta.input || {},
    saida: ferramenta.saida,
    rotulo: ferramenta.rotulo,
  }), []);

  const alvoLeiDe = useCallback((ferramenta, pergunta = '') => {
    const textoArtigo = `${ferramenta.input?.artigo || ''} ${ferramenta.input?.termo || ''} ${pergunta}`;
    const artigoExtraido = textoArtigo.match(/\bart(?:igo)?\.?\s*(\d+(?:\s*[-–]\s*[A-Za-z])?)/i)?.[1]
      ?.replace(/\s+/g, '') || null;
    return {
      leiId: ferramenta.nome === 'ler_lei' ? ferramenta.input?.id : null,
      leiHint: ferramenta.input?.diploma || ferramenta.input?.termo || '',
      artigo: ferramenta.input?.artigo || artigoExtraido,
      ts: Date.now(),
    };
  }, []);

  useEffect(() => {
    setFocoDados(null);
    setEvidenciasDados([]);
  }, [ativaId]);

  useEffect(() => {
    const ferramentas = (ultimaAssist?.passos || []).filter((p) => p.tipo === 'ferramenta' && p.saida != null
      && ['listar_empresas', 'dados_empresa', 'faturamento'].includes(p.nome));
    if (!ferramentas.length) return;
    setEvidenciasDados((prev) => {
      const novas = ferramentas.map(evidenciaDe);
      const chaves = new Set(novas.map((e) => e.chave));
      const iguais = novas.every((n) => prev.some((e) => e.chave === n.chave && e.saida === n.saida));
      if (iguais) return prev;
      return [...prev.filter((e) => !chaves.has(e.chave)), ...novas].slice(-8);
    });
  }, [ultimaAssist?.passos, evidenciaDe]);

  useEffect(() => {
    const onFonte = (event) => {
      const ferramenta = event.detail;
      if (!ferramenta?.nome) return;
      if (['buscar_lei', 'ler_lei', 'grep_lei'].includes(ferramenta.nome)) {
        const pergunta = [...mensagens].reverse().find((m) => m.role === 'user')?.texto || '';
        setAlvoLei(alvoLeiDe(ferramenta, pergunta));
        setPainel('leis');
        return;
      }
      const evidencia = evidenciaDe(ferramenta);
      setEvidenciasDados((prev) => [...prev.filter((e) => e.chave !== evidencia.chave), evidencia].slice(-8));
      setFocoDados(evidencia.chave);
      setPainel('dados');
    };
    window.addEventListener('ci-consultor-fonte', onFonte);
    return () => window.removeEventListener('ci-consultor-fonte', onFonte);
  }, [mensagens, evidenciaDe, alvoLeiDe]);

  useEffect(() => {
    rolarParaFim(enviando);
  }, [mensagens.length, passosSnap, ferrSnap, ferrExecSnap, streamFim, enviando, textoLenSnap]);


  // Sessões: banco (logado) ou localStorage (fallback)
  useEffect(() => {
    if (authLoading) return;

    async function carregarLocal() {
      let idx = store.lerIndice();
      let ativa = store.lerAtiva();
      if (idx.length === 0) {
        const c = store.novaConversa();
        idx = [c]; ativa = c.id;
        store.salvarIndice(idx); store.salvarAtiva(ativa);
      }
      if (!ativa || !idx.some((c) => c.id === ativa)) ativa = idx[0].id;
      const msgs = sanitizarMensagens(store.lerMensagens(ativa));
      setConversas(idx);
      setAtivaId(ativa);
      setMensagens(msgs);
      prevLenRef.current = msgs.length;
      colarFundoRef.current = true;
    }

    if (!token) {
      dbAtivoRef.current = false;
      carregarLocal();
      return;
    }

    (async () => {
      const dados = await consultorApi.listarConversas(token);
      if (dados === null) {
        dbAtivoRef.current = false;
        await carregarLocal();
        return;
      }

      dbAtivoRef.current = true;
      let idx = dados.conversas;
      setResumosUsuario(dados.resumosUsuario || 0);
      let ativa = store.lerAtiva();

      if (idx.length === 0) {
        const c = store.novaConversa();
        const criada = await consultorApi.criarConversa(token, { id: c.id, titulo: c.titulo });
        idx = [criada || c];
        ativa = idx[0].id;
      }

      if (!ativa || !idx.some((c) => c.id === ativa)) ativa = idx[0].id;

      const doBanco = await consultorApi.carregarMensagens(token, ativa);
      const doLocal = store.lerMensagens(ativa);
      const bruto = (doBanco && doBanco.length > 0) ? doBanco : (doLocal.length > 0 ? doLocal : doBanco || []);
      const msgs = sanitizarMensagens(bruto);

      store.salvarIndice(idx);
      store.salvarAtiva(ativa);
      store.salvarMensagens(ativa, msgs);

      setConversas(idx);
      setAtivaId(ativa);
      setMensagens(msgs);
      prevLenRef.current = msgs.length;
      colarFundoRef.current = true;
    })();
  }, [token, authLoading]);

  // persiste o índice sempre que muda
  useEffect(() => { if (conversas.length) store.salvarIndice(conversas); }, [conversas]);

  useEffect(() => {
    const onNav = (event) => {
      if (event.detail === 'nova') novaConversa();
      if (event.detail === 'historico') document.querySelector('.cons__header-conversa button')?.click();
      if (event.detail === 'fontes') setPainel('leis');
    };
    window.addEventListener('ci-consultor-nav', onNav);
    return () => window.removeEventListener('ci-consultor-nav', onNav);
  }, [novaConversa]);


  // refs espelho para o cleanup do unmount (evita stale closures)
  const ativaIdRef = useRef(ativaId);
  const mensagensRef = useRef(mensagens);
  useEffect(() => { ativaIdRef.current = ativaId; }, [ativaId]);
  useEffect(() => { mensagensRef.current = mensagens; }, [mensagens]);

  // cleanup: salva estado no localStorage — NÃO aborta stream (continua em background)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const id = ativaIdRef.current;
      const msgs = mensagensRef.current;
      if (id && msgs.length) {
        store.salvarMensagens(id, msgs);
      }
    };
  }, []);

  // Sincroniza localStorage → tela só ao VOLTAR para /consultor com stream em background (não durante stream local)
  useEffect(() => {
    const veioDeFora = prevPathRef.current !== '/consultor' && pathname === '/consultor';
    prevPathRef.current = pathname;
    if (pathname !== '/consultor' || !ativaId) return undefined;

    const streamEmBackground = consultorNotify.streaming && !streamLocalRef.current;
    if (!streamEmBackground && !veioDeFora) return undefined;

    const syncFromCache = () => {
      const cached = store.lerMensagens(ativaId);
      if (!cached.length) return;
      const vivo = mensagensRef.current;
      if (cached.length < vivo.length) return;
      const lastCached = cached[cached.length - 1];
      const lastVivo = vivo[vivo.length - 1];
      const cacheMaisNovo = cached.length > vivo.length
        || (lastCached?.role === 'assistant' && lastCached !== lastVivo
          && (lastCached.passos?.length || 0) >= (lastVivo?.passos?.length || 0));
      if (!cacheMaisNovo && vivo.length) return;
      mensagensRef.current = cached;
      setMensagens(cached);
      if (lastCached?.role === 'assistant' && !lastCached?.streaming && lastCached?.meta) {
        setEnviando(false);
      } else if (consultorNotify.streaming) {
        setEnviando(true);
      }
    };

    syncFromCache();
    if (!streamEmBackground) return undefined;
    const t = setInterval(syncFromCache, 1500);
    return () => clearInterval(t);
  }, [pathname, ativaId, consultorNotify.streaming]);

  // salva mensagens + título automático (título só após stream)
  useEffect(() => {
    if (!ativaId) return;
    store.salvarMensagens(ativaId, mensagens);
    if (enviando) return;
    const cresceu = mensagens.length > prevLenRef.current;
    prevLenRef.current = mensagens.length;
    if (!cresceu) return; // load/troca, não um turno novo
    setConversas((prev) => prev.map((c) => {
      if (c.id !== ativaId) return c;
      const primeira = mensagens.find((m) => m.role === 'user');
      const titulo = c.titulo && c.titulo !== 'Nova conversa'
        ? c.titulo
        : (primeira ? store.tituloDePergunta(primeira.texto) : c.titulo);
      return { ...c, titulo, atualizadoEm: Date.now() };
    }));
  }, [mensagens, enviando, ativaId]);

  function ajustarAltura(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  function atualizarUltima(updater) {
    const lista = mensagensRef.current;
    if (!lista.length) return;
    const copia = [...lista];
    const i = copia.length - 1;
    copia[i] = updater(copia[i]);
    mensagensRef.current = copia;
    if (ativaIdRef.current) {
      store.salvarMensagens(ativaIdRef.current, copia);
    }
    if (mountedRef.current) {
      setMensagens(copia);
    }
  }

  function concluirEnvio() {
    streamLocalRef.current = false;
    if (mountedRef.current) {
      setEnviando(false);
    }
    consultorNotify.aoConcluirStream();
  }

  /** Mensagens salvas nunca devem reabrir com streaming ou status preso. */
  function sanitizarMensagens(msgs) {
    return (msgs || []).map((m) => {
      if (m.role !== 'assistant') return m;
      return {
        ...m,
        streaming: false,
        passos: (m.passos || []).filter((p) => p.tipo !== 'status'),
      };
    });
  }

  useEffect(() => {
    if (!token) {
      setNomeEscritorio('');
      setConfigConsultorPronta(false);
      return;
    }
    (async () => {
      const cfg = await consultorApi.carregarConfig(token);
      if (!cfg) {
        setConfigConsultorPronta(true);
        return;
      }
      const lista = cfg.modelos?.length ? cfg.modelos : MODELOS_PADRAO;
      setModelosLista(lista);
      const ids = lista.map((m) => m.id);
      let id = cfg.modelo;
      if (!ids.includes(id)) id = cfg.modeloRecomendado || cfg.modelo || ids[0];
      setModeloId(id);
      const m = lista.find((x) => x.id === id);
      setContextoMax(m?.contexto || cfg.contextoMax || 200000);
      if (cfg.limiteUsd != null) setLimiteUsd(cfg.limiteUsd);
      setNomeEscritorio(String(cfg.nomeEscritorio || '').trim());
      setConfigConsultorPronta(true);
    })();
  }, [token]);

  // consumo do escritório (tokens/buscas/custo) pra mostrar na barra
  async function carregarUso() {
    try {
      const tk = typeof window !== 'undefined' ? localStorage.getItem('auth_token') : null;
      if (!tk) return;
      const resp = await fetch(getApiUrl('/api/consultor/uso'), { headers: { Authorization: `Bearer ${tk}` } });
      if (resp.ok) {
        const dados = await resp.json();
        setUso(dados);
        if (dados.limiteUsd != null) setLimiteUsd(dados.limiteUsd);
        if (
          !dados.chavePropria
          && dados.limiteUsd > 0
          && dados.mes?.custoUsd >= dados.limiteUsd
        ) {
          setLimiteModal(true);
        }
      }
    } catch { /* silencioso — consumo é informativo */ }
  }

  useEffect(() => { if (token) carregarUso(); }, [token]);

  /** Interrompe stream em andamento e libera o composer (texto, mic, nova sessão). */
  function pararGeracao() {
    abortRef.current?.abort();
    abortRef.current = null;
    playbackRef.current?.destruir();
    playbackRef.current = null;
    streamLocalRef.current = false;
    setEnviando(false);
    consultorNotify.setStreaming(false);
    atualizarUltima((m) => {
      const passos = (m.passos || []).filter((p) => p.tipo !== 'status');
      return {
        ...m,
        streaming: false,
        passos: passos.length
          ? passos
          : [criarPassoErro('Resposta interrompida.', { codigo: 'cancelado' })],
      };
    });
  }

  async function garantirConversaNoBanco(authToken, conversa) {
    let criada = await consultorApi.criarConversa(authToken, { id: conversa.id, titulo: conversa.titulo });
    if (!criada) {
      criada = await consultorApi.criarConversa(authToken, { titulo: conversa.titulo });
    }
    return criada || conversa;
  }

  /** Chama o backend — modo Claude Code (conversaId+pergunta) ou legado (mensagens). */
  async function chamarConsultor(payload) {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    const inicio = Date.now();
    const authToken = typeof window !== 'undefined' ? localStorage.getItem('auth_token') : null;
    let playback = null;
    try {
      const body = payload.conversaId
        ? { conversaId: payload.conversaId, pergunta: payload.pergunta, modelo: modeloId }
        : { mensagens: payload.mensagens, modelo: modeloId };

      const resp = await fetch(getApiUrl('/api/consultor/mensagem'), {
        method: 'POST',
        signal: abort.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(body),
      });

      if (!resp.ok || !resp.body) {
        let motivo = 'Não consegui responder agora.';
        if (resp.status === 401) {
          try {
            const j = await resp.json();
            if (j?.error) motivo = j.error;
          } catch { /* sem corpo */ }
          if (!motivo.includes('login') && !motivo.includes('expirad')) {
            motivo = 'Sua sessão expirou. Entre novamente para continuar usando o Consultor.';
          }
          logout();
          openLoginModal();
          atualizarUltima((m) => ({
            ...m,
            passos: [criarPassoErro(motivo, { status: 401 })],
            streaming: false,
          }));
          concluirEnvio();
          return;
        }
        if (resp.status === 402) {
          try {
            const j = await resp.json();
            if (j?.limiteUsd != null) setLimiteUsd(j.limiteUsd);
          } catch { /* sem corpo */ }
          setLimiteModal(true);
          motivo = 'Limite mensal de IA atingido.';
        } else {
          try { const j = await resp.json(); if (j?.error) motivo = j.error; } catch { /* sem corpo */ }
        }
        atualizarUltima((m) => ({
          ...m,
          passos: [criarPassoErro(motivo, { status: resp.status })],
          streaming: false,
        }));
        concluirEnvio();
        carregarUso();
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      playback = criarStreamPlayback({
        aplicar: (passos) => {
          atualizarUltima((m) => ({ ...m, passos }));
        },
        finalizar: ({ passos, meta, erro }) => {
          playbackRef.current = null;
          playback?.destruir();
          if (abort.signal.aborted) return;
          const segundos = meta?.segundos != null
            ? Math.round(meta.segundos)
            : Math.round(Math.max(0, (Date.now() - inicio) / 1000));
          atualizarUltima((m) => ({
            ...m,
            passos,
            meta: erro ? m.meta : {
              segundos,
              tokens: meta?.tokens || 0,
              tokensEntrada: meta?.tokensEntrada || 0,
              tokensSaida: meta?.tokensSaida || 0,
              cortou: meta?.cortou || null,
            },
            streaming: false,
          }));
          concluirEnvio();
          abortRef.current = null;
          carregarUso();
          if (dbAtivoRef.current && authToken) {
            consultorApi.listarConversas(authToken).then((dados) => {
              if (dados) {
                setConversas(dados.conversas);
                setResumosUsuario(dados.resumosUsuario || 0);
              }
            });
          }
        },
      });
      playbackRef.current = playback;

      let recebeuFim = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocos = buffer.split('\n\n');
        buffer = blocos.pop();
        for (const bloco of blocos) {
          const ev = parseSSE(bloco);
          if (!ev) continue;
          if (ev.evento === 'fim') {
            recebeuFim = true;
            const segundos = Math.round(Math.max(0, (Date.now() - inicio) / 1000));
            ev.dado = {
              ...ev.dado,
              segundos,
            };
          }
          playback.processar(ev);
          if (ev.evento === 'erro') recebeuFim = true;
        }
      }

      if (!recebeuFim) {
        const segundos = Math.round(Math.max(0, (Date.now() - inicio) / 1000));
        playback.encerrarSemFim(segundos);
      }
    } catch (e) {
      if (e?.name === 'AbortError' || abort.signal.aborted) return;
      playbackRef.current = null;
      playback?.destruir();
      atualizarUltima((m) => ({
        ...m,
        passos: [criarPassoErro('Erro de conexao com o Consultor.', { codigo: 'conexao' })],
        streaming: false,
      }));
      concluirEnvio();
      abortRef.current = null;
      carregarUso();
    }
  }

  function mensagemConfirmacao(passo) {
    const f = passo?.ferramenta || 'acao';
    return `Sim, confirmo. Pode aplicar (${f}) com confirmar=true.`;
  }

  function mensagemCancelamento(passo) {
    const f = passo?.ferramenta || 'acao';
    return `Cancelo a ${f}. Nao aplique a alteracao.`;
  }

  function marcarConfirmacaoResolvida(id, resolvido) {
    setMensagens((lista) => lista.map((m) => {
      if (m.role !== 'assistant' || !m.passos?.length) return m;
      const tem = m.passos.some((p) => p.tipo === 'confirmacao' && p.id === id);
      if (!tem) return m;
      return {
        ...m,
        passos: m.passos.map((p) => (
          p.tipo === 'confirmacao' && p.id === id ? { ...p, resolvido } : p
        )),
      };
    }));
  }

  function aoConfirmarAcao(passo) {
    if (enviando || !passo?.id) return;
    marcarConfirmacaoResolvida(passo.id, 'confirmado');
    enviar(mensagemConfirmacao(passo));
  }

  function aoCancelarAcao(passo) {
    if (enviando || !passo?.id) return;
    marcarConfirmacaoResolvida(passo.id, 'cancelado');
    enviar(mensagemCancelamento(passo));
  }

  function enviar(texto) {
    const pergunta = (texto ?? entrada).trim();
    if (!pergunta || enviando || !ativaId) return;

    setEntrada('');
    if (campoRef.current) campoRef.current.style.height = 'auto';
    colarFundoRef.current = true;
    setEnviando(true);
    streamLocalRef.current = true;
    consultorNotify.setStreaming(true);
    setMensagens((m) => {
      const next = [
        ...m,
        { role: 'user', texto: pergunta },
        { role: 'assistant', passos: [], meta: null, streaming: true, inicioMs: Date.now() },
      ];
      mensagensRef.current = next;
      if (ativaIdRef.current) store.salvarMensagens(ativaIdRef.current, next);
      return next;
    });

    if (dbAtivoRef.current) {
      chamarConsultor({ conversaId: ativaId, pergunta });
      return;
    }

    const historico = [
      ...mensagens.map((m) => (m.role === 'user'
        ? { role: 'user', content: m.texto }
        : { role: 'assistant', content: textoResposta(m) })),
      { role: 'user', content: pergunta },
    ];
    chamarConsultor({ mensagens: historico });
  }

  function aoTeclar(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      enviar();
    }
  }

  // ── sessões (conversas) ──────────────────────────────────────────
  async function novaConversa() {
    if (enviando) pararGeracao();
    if (ativaId) store.salvarMensagens(ativaId, mensagens);
    const c = store.novaConversa();
    if (dbAtivoRef.current && token) {
      const criada = await garantirConversaNoBanco(token, c);
      c.id = criada.id;
      c.titulo = criada.titulo || c.titulo;
    }
    setConversas((prev) => [c, ...prev]);
    setAtivaId(c.id); store.salvarAtiva(c.id);
    setMensagens([]); prevLenRef.current = 0;
    colarFundoRef.current = true;
  }

  async function abrirConversa(id) {
    if (id === ativaId) return;
    if (enviando) pararGeracao();
    store.salvarMensagens(ativaId, mensagens);
    let msgs = sanitizarMensagens(store.lerMensagens(id));
    if (dbAtivoRef.current && token) {
      const doBanco = await consultorApi.carregarMensagens(token, id);
      if (doBanco && doBanco.length > 0) msgs = sanitizarMensagens(doBanco);
      store.salvarMensagens(id, msgs);
    }
    setAtivaId(id); store.salvarAtiva(id);
    setMensagens(msgs); prevLenRef.current = msgs.length;
    colarFundoRef.current = true;
  }

  function renomearConversa(id, titulo) {
    const t = String(titulo || '').trim();
    if (!t) return;
    setConversas((prev) => prev.map((c) => (c.id === id ? { ...c, titulo: t } : c)));
    if (dbAtivoRef.current && token) consultorApi.renomearConversaApi(token, id, t);
  }

  async function apagarConversa(id) {
    if (enviando && id === ativaId) pararGeracao();
    if (dbAtivoRef.current && token) await consultorApi.apagarConversaApi(token, id);
    store.apagarMensagens(id);
    const resto = conversas.filter((c) => c.id !== id);
    if (resto.length === 0) {
      const c = store.novaConversa();
      if (dbAtivoRef.current && token) {
        const criada = await garantirConversaNoBanco(token, c);
        c.id = criada.id;
      }
      setConversas([c]); setAtivaId(c.id); store.salvarAtiva(c.id);
      setMensagens([]); prevLenRef.current = 0;
      return;
    }
    setConversas(resto);
    if (id === ativaId) {
      const prox = [...resto].sort((a, b) => (b.atualizadoEm || 0) - (a.atualizadoEm || 0))[0];
      await abrirConversa(prox.id);
    }
  }

  // arrasta o divisor pra redimensionar o painel de leis (largura em px)
  function iniciarResize(e) {
    e.preventDefault();
    const mover = (ev) => {
      const x = ev.clientX ?? ev.touches?.[0]?.clientX;
      if (x == null) return;
      const w = Math.min(Math.max(window.innerWidth - x, 340), Math.round(window.innerWidth * 0.7));
      setLeisLargura(w);
    };
    const parar = () => {
      document.removeEventListener('mousemove', mover);
      document.removeEventListener('mouseup', parar);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', mover);
    document.addEventListener('mouseup', parar);
  }

  // clicar numa citação (LC 123 / art. 18) na resposta → abre o painel e mira o artigo
  function abrirCitacaoLei({ leiHint, artigo }) {
    setPainel('leis');
    setAlvoLei({ leiHint, artigo, ts: Date.now() });
  }

  // gate de login — mesmo padrão de Empresas, CNPJ, Fiscal (LoginPrompt solto, sem .cons)
  if (authLoading) {
    return (
      <div className="login-prompt">
        <p className="login-prompt__texto">Carregando…</p>
      </div>
    );
  }
  if (!token) return <LoginPrompt />;

  const vazio = mensagens.length === 0;
  // Janela de contexto = tokens de ENTRADA da última resposta (o que a Anthropic recebeu).
  // Não somar todas as respostas — isso é custo acumulado, não tamanho do contexto.
  const ultimaComContexto = [...mensagens].reverse().find(
    (m) => m.role === 'assistant' && (m.meta?.tokensEntrada || 0) > 0,
  );
  const contextoAtual = ultimaComContexto?.meta?.tokensEntrada || 0;
  const tokensAcumulados = mensagens.reduce((s, m) => s + (m.meta?.tokens || 0), 0);
  const pctContexto = Math.min(100, (contextoAtual / contextoMax) * 100);
  const convAtiva = conversas.find((c) => c.id === ativaId);
  const resumosConversa = convAtiva?.resumosContexto || 0;
  const modeloAtual = modelosLista.find((m) => m.id === modeloId) || modelosLista[0];
  const modeloNome = modeloAtual?.rotuloCurto || modeloAtual?.rotulo || modeloAtual?.nome || 'Consulta rapida';

  return (
    <div
      className="cons-page cons-page--wide"
      style={{ '--leis-col': leisLargura ? `${leisLargura}px` : '48%' }}
    >
      <header className="cons__header">
        <div className="cons__header-identidade">
          <span><strong>Consultor IA</strong><small>Pesquisa contábil assistida</small></span>
        </div>
        <div className="cons__header-conversa">
          <ConversasMenu
            conversas={conversas}
            ativaId={ativaId}
            onNova={novaConversa}
            onAbrir={abrirConversa}
            onRenomear={renomearConversa}
            onApagar={apagarConversa}
          />
        </div>
        <div className="cons__header-acoes">
          <button
            type="button"
            className={`cons__leis-btn ${painel === 'leis' ? 'cons__leis-btn--ativo' : ''}`}
            onClick={() => setPainel((v) => v === 'leis' ? null : 'leis')}
            title="Base de leis"
          >
            <IconeLei size={15} /> Leis
          </button>
          {evidenciasDados.length > 0 && (
            <button
              type="button"
              className={`cons__leis-btn ${painel === 'dados' ? 'cons__leis-btn--ativo' : ''}`}
              onClick={() => { setFocoDados(null); setPainel((v) => v === 'dados' ? null : 'dados'); }}
              title="Dados consultados"
            >
              <IconeFerramenta size={15} /> Dados
            </button>
          )}
        </div>
      </header>

      <div className={`cons ${painel ? '' : 'cons--sl'}`.trim()}>
        <section className="cons__chat">

        <div className="cons__mensagens ui-scroll-y" ref={listaRef} onScroll={onScrollMensagens}>
          <div className="cons__coluna">
            {vazio && (
              <ConsultorWelcome
                conversaId={ativaId}
                nomeEscritorio={nomeEscritorio}
                configPronta={configConsultorPronta}
                onPrompt={setEntrada}
              />
            )}
            {mensagens.map((msg, i) => {
              const perguntaAnterior = [...mensagens].slice(0, i).reverse().find((m) => m.role === 'user')?.texto;
              return (
              <div key={i} className={`cons__msg cons__msg--${msg.role}`}>
                {msg.role === 'user' ? (
                  <div className="cons__user">{msg.texto}</div>
                ) : (
                  <Transcript
                    passos={msg.passos}
                    meta={msg.meta}
                    modo={modo}
                    streaming={msg.streaming}
                    inicioMs={msg.inicioMs}
                    onCitarLei={abrirCitacaoLei}
                    authToken={token}
                    onRegerar={perguntaAnterior ? () => enviar(perguntaAnterior) : undefined}
                    onConfirmarAcao={aoConfirmarAcao}
                    onCancelarAcao={aoCancelarAcao}
                  />
                )}
              </div>
            );})}
            <div ref={fimRef} />
          </div>
        </div>

        <div className="cons__rodape">
          <div className="cons__coluna">
            <div className="cons__composer">
              <div className="cons__entrada">
                <textarea
                  ref={campoRef}
                  className="cons__campo"
                  placeholder={'Pergunte ao consultor\u2026'}
                  rows={1}
                  value={entrada}
                  onChange={(e) => { setEntrada(e.target.value); ajustarAltura(e.target); }}
                  onKeyDown={aoTeclar}
                />
                <MicrofoneInput
                  valor={entrada}
                  onChange={setEntrada}
                  onAjustarAltura={ajustarAltura}
                  campoRef={campoRef}
                  disabled={enviando}
                />
                <button
                  type="button"
                  className="cons__enviar"
                  onClick={() => (enviando ? pararGeracao() : enviar())}
                  disabled={!enviando && !entrada.trim()}
                  aria-label={enviando ? 'Parar' : 'Enviar'}
                >
                  {enviando ? <IconeParar /> : <IconeEnviar />}
                </button>
              </div>
              <div className="cons__composer-bar">
                <div className="cons__composer-dir">
                  <ConsumoHeader
                    contextoAtual={contextoAtual}
                    tokensAcumulados={tokensAcumulados}
                    pctContexto={pctContexto}
                    contextoMax={contextoMax}
                    modeloNome={modeloNome}
                    modeloId={modeloId}
                    uso={uso}
                    resumosConversa={resumosConversa}
                    resumosUsuario={resumosUsuario}
                    fmtTokens={fmtTokens}
                    fmtUsd={fmtUsd}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
        </section>

        {painel && (
          <>
            <div
              className="cons__divisor"
              onMouseDown={iniciarResize}
              role="separator"
              aria-orientation="vertical"
            aria-label="Redimensionar painel contextual"
              title="Arraste para redimensionar"
            />
            {painel === 'leis' && <LeisPanel onFechar={() => setPainel(null)} alvo={alvoLei} />}
            {painel === 'dados' && <DadosPanel evidencias={evidenciasDados} foco={focoDados} onFechar={() => setPainel(null)} />}
          </>
        )}
      </div>

      <LimiteConsultorModal
        aberto={limiteModal}
        onFechar={() => setLimiteModal(false)}
        nomeEscritorio={nomeEscritorio}
      />
    </div>
  );
}
