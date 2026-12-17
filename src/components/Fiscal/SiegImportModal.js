'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import { notificarFimSieg } from '@/lib/siegFimToast';
import {
  liberarPollSiegJob,
  registrarPollSiegJob,
} from '@/lib/siegJobPollRegistry';
import {
  enxugarProgressoUnit,
  limparSiegUnitSessao,
  lerSiegUnitSessao,
  salvarSiegUnitSessao,
  sessaoUnitConcluida,
  sessaoUnitEmAndamento,
  slugTenantSiegUnit,
  temSiegUnitSessaoViva,
} from '@/lib/siegUnitSessao';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';

/**
 * Importar XMLs do Cofre SIEG.
 *
 * Fluxo único: Montar pedido → Baixar e gravar → Resultado.
 * Consulta (`contar`) é opcional via link "Só ver quantos tem".
 * Sessão unitária: sobrevive à navegação SPA — reanexa poll
 * do job em andamento; ao terminar, mantém resumo + log até "Novo período".
 * Reusa o shell do modal de import do faturamento.
 */
const TIPOS = [
  { id: 1, label: 'NF-e' },
  { id: 4, label: 'NFC-e' },
  { id: 3, label: 'NFS-e' },
  { id: 2, label: 'CT-e' },
  { id: 5, label: 'CF-e' },
];

/**
 * CT-e hoje não entra no faturamento — é o único desmarcado por padrão.
 * CF-e (SAT): o preview já somava a contagem de CF-e do Cofre,
 * mas o tipo nunca ia no pedido — empresa com SAT não recebia nada. Custa zero
 * quando não há CF-e, porque o motor conta antes e pula tipo zerado.
 */
const TIPOS_PADRAO = [1, 4, 3, 5];

/** `2025-10-01..2025-11-30` → { inicio, fim } */
export function parseJanelaDivergencia(janela) {
  const m = String(janela || '').trim().match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
  if (!m) return null;
  return { inicio: m[1], fim: m[2] };
}

/** Rótulo do Cofre (`NFe`, `NF-e`, …) → id SIEG. */
export function tipoSiegRotuloParaId(tipo) {
  const raw = String(tipo || '').trim();
  if (/^[1-5]$/.test(raw)) return Number(raw);
  const norm = raw.replace(/-/g, '').toUpperCase();
  if (norm === 'NFE') return 1;
  if (norm === 'CTE') return 2;
  if (norm === 'NFSE') return 3;
  if (norm === 'NFCE') return 4;
  if (norm === 'CFE' || norm === 'CFESAT') return 5;
  const hit = TIPOS.find((t) => t.label.replace(/-/g, '').toUpperCase() === norm);
  return hit?.id ?? null;
}

/**
 * Une divergências do gate num pedido mínimo (período × tipos × sentidos).
 * Várias janelas → do início mais cedo ao fim mais tarde (idempotente no meio).
 */
export function pedidoDasDivergencias(divergencias) {
  const lista = Array.isArray(divergencias) ? divergencias : [];
  let inicio = null;
  let fim = null;
  const tiposSet = new Set();
  const sentidosSet = new Set();
  for (const d of lista) {
    const j = parseJanelaDivergencia(d?.janela);
    if (!j) continue;
    if (!inicio || j.inicio < inicio) inicio = j.inicio;
    if (!fim || j.fim > fim) fim = j.fim;
    const tid = tipoSiegRotuloParaId(d?.tipo);
    if (tid) tiposSet.add(tid);
    if (d?.sentido === 'entrada' || d?.sentido === 'saida') sentidosSet.add(d.sentido);
  }
  if (!inicio || !fim || !tiposSet.size || !sentidosSet.size) return null;
  return {
    inicio,
    fim,
    tipos: [...tiposSet].sort((a, b) => a - b),
    sentidos: ['saida', 'entrada'].filter((s) => sentidosSet.has(s)),
  };
}

/** Separador visual no log entre 1ª importação e correção do que faltou. */
export function linhaLogCorrecao(pedido) {
  const partes = [];
  if (pedido?.inicio && pedido?.fim) partes.push(`${pedido.inicio} → ${pedido.fim}`);
  if (pedido?.tipos?.length) {
    partes.push(pedido.tipos.map((id) => TIPOS.find((t) => t.id === id)?.label || id).join(', '));
  }
  if (pedido?.sentidos?.length) {
    partes.push(pedido.sentidos.map((s) => (s === 'entrada' ? 'recebidas' : 'emitidas')).join(' + '));
  }
  return {
    chave: '__correcao',
    tipo: 'aviso',
    rotulo: 'Correção',
    selo: 'reimportando o que faltou',
    seloVariant: 'aviso',
    texto: partes.length ? partes.join(' · ') : 'Só o que o Cofre pediu e não veio.',
  };
}

function IconSiegBaixada() {
  return (
    <svg className="sieg-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path fill="currentColor" d="M8 2a.75.75 0 0 1 .75.75v6.19l2.22-2.22a.75.75 0 1 1 1.06 1.06l-3.5 3.5a.75.75 0 0 1-1.06 0l-3.5-3.5a.75.75 0 0 1 1.06-1.06l2.22 2.22V2.75A.75.75 0 0 1 8 2Zm-4.5 10.5h9a.75.75 0 0 1 0 1.5h-9a.75.75 0 0 1 0-1.5Z" />
    </svg>
  );
}
function IconSiegEntrou() {
  return (
    <svg className="sieg-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path fill="currentColor" d="M2.5 8a.75.75 0 0 1 .75-.75h6.19L7.22 5.03a.75.75 0 0 1 1.06-1.06l3.5 3.5a.75.75 0 0 1 0 1.06l-3.5 3.5a.75.75 0 1 1-1.06-1.06l2.22-2.22H3.25A.75.75 0 0 1 2.5 8Z" />
    </svg>
  );
}
function IconSiegDup() {
  return (
    <svg className="sieg-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path fill="currentColor" d="M8 1.5A6.5 6.5 0 1 0 14.5 8 6.51 6.51 0 0 0 8 1.5Zm0 11.5A5 5 0 1 1 13 8a5 5 0 0 1-5 5Zm2.03-6.47a.75.75 0 0 1 0 1.06l-2.5 2.5a.75.75 0 0 1-1.06 0l-1-1a.75.75 0 1 1 1.06-1.06l.47.47 1.97-1.97a.75.75 0 0 1 1.06 0Z" />
    </svg>
  );
}
function IconSiegFalha() {
  return (
    <svg className="sieg-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path fill="currentColor" d="M8.87 2.4a1 1 0 0 0-1.74 0L1.2 12.1A1 1 0 0 0 2.07 13.5h11.86a1 1 0 0 0 .87-1.4L8.87 2.4ZM8 6.25a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0V7A.75.75 0 0 1 8 6.25Zm0 5.5a.85.85 0 1 1 0-1.7.85.85 0 0 1 0 1.7Z" />
    </svg>
  );
}
function IconSiegOk() {
  return (
    <svg className="sieg-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path fill="currentColor" d="M8 1.5A6.5 6.5 0 1 0 14.5 8 6.51 6.51 0 0 0 8 1.5Zm2.78 4.72a.75.75 0 0 1 0 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0l-1.5-1.5a.75.75 0 1 1 1.06-1.06l.97.97 2.72-2.72a.75.75 0 0 1 1.06 0Z" />
    </svg>
  );
}
function primeiroDiaMes(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function ultimoDiaMes(d) {
  const u = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${u.getFullYear()}-${String(u.getMonth() + 1).padStart(2, '0')}-${String(u.getDate()).padStart(2, '0')}`;
}

function tempoLegivel(minutos) {
  if (!minutos) return 'segundos';
  if (minutos < 60) return `~${minutos} min`;
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return m ? `~${h}h${String(m).padStart(2, '0')}` : `~${h}h`;
}

/** SIEG: baixar-xmls ~31 s (2/min) · contar-xmls ~13 s (5/min). */
const SIEG_SEG_POR_CHAMADA = 31;
const SIEG_SEG_CONTAR = 13;

/**
 * Estimativa com contar-primeiro: contagens (janela×sentido) + baixar só combos
 * (páginas extras se volume alto). Pior caso ≈ todos os tipos com nota.
 */
function estimarTempoSieg({ janelas, nSentidos, nTipos, notas = 0 }) {
  const j = Math.max(1, Number(janelas) || 1);
  const s = Math.max(1, Number(nSentidos) || 1);
  const t = Math.max(1, Number(nTipos) || 1);
  const combos = j * s * t;
  const contagens = j * s;
  const extras = Math.max(0, Math.ceil(Math.max(0, Number(notas) || 0) / 50) - 1);
  const baixar = combos + extras;
  const segundos = contagens * SIEG_SEG_CONTAR + baixar * SIEG_SEG_POR_CHAMADA;
  const segundosAntigo = baixar * SIEG_SEG_POR_CHAMADA;
  const minutos = segundos > 0 ? Math.max(1, Math.ceil(segundos / 60)) : 0;
  return {
    chamadas: contagens + baixar,
    contagens,
    baixar,
    segundos,
    minutos,
    segundosAntigo,
    minutosAntigo: segundosAntigo > 0 ? Math.max(1, Math.ceil(segundosAntigo / 60)) : 0,
  };
}

function fmtDuracao(segundos) {
  const s = Math.max(0, Math.floor(Number(segundos) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m}min ${r}s` : `${m}min`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h}h${String(mm).padStart(2, '0')}` : `${h}h`;
}

function brData(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return iso || '—';
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

function brQuando(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

/** Datas ISO (YYYY-MM-DD) viram badge visual no log / erros. */
function textoComDatasBadge(texto) {
  const raw = String(texto ?? '');
  if (!raw) return raw;
  const re = /(\d{4}-\d{2}-\d{2})/g;
  const parts = [];
  let last = 0;
  let m;
  let k = 0;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) parts.push(raw.slice(last, m.index));
    parts.push(
      <span key={`d-${k++}`} className="sieg-data-badge">{brData(m[1])}</span>
    );
    last = m.index + m[1].length;
  }
  if (last < raw.length) parts.push(raw.slice(last));
  return parts.length ? parts : raw;
}

function LinhaLogSieg({ linha, ativa }) {
  const badges = Array.isArray(linha?.badges) ? linha.badges : [];
  const periodo = linha?.periodo;
  const passo = !!(linha?.chave && (periodo || linha?.rotulo));
  const procurando = ativa || linha?.estado === 'procurando';
  const c = linha?.contagens;
  const tipoLinha = procurando ? 'info' : (linha?.tipo || 'info');

  return (
    <p className={`sieg-log__linha sieg-log__linha--${tipoLinha}${ativa ? ' sieg-log__linha--ativa' : ''}`}>
      {badges.length > 0 && (
        <span className="sieg-log__badges" aria-hidden={false}>
          {badges.map((b, i) => (
            <span key={`${b.k}-${i}`} className={`sieg-log-badge sieg-log-badge--${b.k || 'doc'}`}>
              {b.label}
            </span>
          ))}
        </span>
      )}
      {passo ? (
        <>
          {linha.rotulo && <span className="sieg-log__rotulo">{linha.rotulo}</span>}
          {periodo?.inicio && periodo?.fim && (
            <span className="sieg-log__periodo" aria-label={`Período ${brData(periodo.inicio)} a ${brData(periodo.fim)}`}>
              <span className="sieg-data-badge">{brData(periodo.inicio)}</span>
              <span className="sieg-log__periodo-sep">–</span>
              <span className="sieg-data-badge">{brData(periodo.fim)}</span>
            </span>
          )}
          <span className="sieg-log__resultado">
            {procurando ? (
              <>
                <span className="sieg-log__spin" aria-hidden="true" />
                <span>Procurando…</span>
                {linha.nota ? <span className="sieg-log__nota"> · {linha.nota}</span> : null}
              </>
            ) : linha.selo ? (
              <span className={`sieg-log-chip${linha.seloVariant === 'ok' ? ' sieg-log-chip--ok' : ''}${linha.seloVariant === 'erro' ? ' sieg-log-chip--erro' : ''}${linha.seloVariant === 'aviso' ? ' sieg-log-chip--aviso' : ''}`}>
                {linha.seloVariant === 'ok' ? <IconSiegOk /> : null}
                {linha.selo}
              </span>
            ) : Array.isArray(linha.chips) && linha.chips.length ? (
              <span className="sieg-log__contagens">
                {linha.chips.map((ch, i) => (
                  <span
                    key={`${ch.label}-${i}`}
                    className={`sieg-log-chip${ch.variant === 'ok' ? ' sieg-log-chip--ok' : ''}${ch.variant === 'erro' ? ' sieg-log-chip--erro' : ''}${ch.variant === 'aviso' ? ' sieg-log-chip--aviso' : ''}${ch.variant === 'dup' ? ' sieg-log-chip--dup' : ''}${ch.variant === 'servico' ? ' sieg-log-chip--servico' : ''}${ch.variant === 'comercio' ? ' sieg-log-chip--comercio' : ''}${ch.variant === 'tomada' ? ' sieg-log-chip--tomada' : ''}`}
                    title={ch.title || undefined}
                  >
                    {ch.label}
                  </span>
                ))}
                {linha.texto ? <span className="sieg-log__nota"> · {linha.texto}</span> : null}
              </span>
            ) : c ? (
              <span className="sieg-log__contagens">
                {c.notas > 0 && <span className="sieg-log-chip">{c.notas} nota{c.notas === 1 ? '' : 's'}</span>}
                {c.salvos > 0 && <span className="sieg-log-chip sieg-log-chip--ok">{c.salvos} salva{c.salvos === 1 ? '' : 's'}</span>}
                {c.duplicadas > 0 && <span className="sieg-log-chip sieg-log-chip--dup">{c.duplicadas} já existiam</span>}
                {c.falhas > 0 && <span className="sieg-log-chip sieg-log-chip--erro">{c.falhas} falha{c.falhas === 1 ? '' : 's'}</span>}
                {c.ignorados > 0 && <span className="sieg-log-chip sieg-log-chip--aviso">{c.ignorados} evt. ignorados</span>}
                {!c.notas && !c.salvos && !c.duplicadas && !c.falhas && (
                  <span className="sieg-log__texto">{linha.resultado || linha.texto}</span>
                )}
              </span>
            ) : (
              <span className="sieg-log__texto">{linha.resultado || linha.texto}</span>
            )}
          </span>
        </>
      ) : (
        <span className="sieg-log__texto">{textoComDatasBadge(linha?.texto)}</span>
      )}
    </p>
  );
}

/** Mantém o histórico do job num único log + linhas finais (eventos / 100%). */
export function linhasLogComFim(linhas, estadoJob, resumo) {
  const SYN = /^(?:__fim|__evt-|__ok|__dup)/;
  const base = Array.isArray(linhas)
    ? linhas.filter((l) => {
      const k = String(l?.chave || '');
      if (k === '__correcao') return true;
      if (SYN.test(k)) return false;
      return !/^Importação (?:concluída|interrompida)\.?$/i.test(String(l?.texto || '').trim());
    })
    : [];

  const dets = Array.isArray(resumo?.eventosIgnoradosDetalhe)
    ? resumo.eventosIgnoradosDetalhe
    : [];
  dets.forEach((ev, i) => {
    const chips = [
      { label: 'Aviso', variant: 'aviso' },
      { label: ev.nome || 'evento SEFAZ', variant: 'aviso' },
    ];
    if (ev.tpEvento) chips.push({ label: String(ev.tpEvento), title: 'Código SEFAZ tpEvento' });
    if (ev.tipoXml) {
      chips.push({
        label: `${ev.tipoXml}${ev.sentido === 'entrada' ? ' recebida' : ev.sentido === 'saida' ? ' emitida' : ''}`,
      });
    }
    const extras = [
      ev.chave ? `chave …${String(ev.chave).slice(-8)}` : null,
      ev.arquivo || null,
      'fonte: procEventoNFe (Cofre) · só cancelamento 110111/110112 altera o faturamento',
    ].filter(Boolean);
    base.push({
      chave: `__evt-${i}`,
      tipo: 'aviso',
      rotulo: 'Evento ignorado',
      chips,
      texto: extras.join(' · '),
    });
  });

  if (Number(resumo?.eventosIgnorados) > 0 && dets.length === 0) {
    base.push({
      chave: '__evt-sum',
      tipo: 'aviso',
      rotulo: 'Eventos',
      selo: `${resumo.eventosIgnorados} ignorado${resumo.eventosIgnorados === 1 ? '' : 's'}`,
      seloVariant: 'aviso',
      texto: 'não são cancelamento (ciência, confirmação, CC-e) — sem contar como falha',
    });
  }

  // Job já parou: fecha linha "Procurando…" órfã (spinner mentiroso).
  if (estadoJob && estadoJob !== 'rodando') {
    const interrompido = estadoJob === 'abortado' || estadoJob === 'interrompido';
    for (let i = 0; i < base.length; i += 1) {
      const l = base[i];
      if (!l || l.estado !== 'procurando') continue;
      base[i] = {
        ...l,
        estado: 'aviso',
        tipo: 'aviso',
        resultado: interrompido ? 'interrompido' : (l.resultado || '—'),
        selo: interrompido ? 'Interrompido' : (l.selo || l.resultado || '—'),
        seloVariant: 'aviso',
      };
    }
  }

  if (estadoJob === 'abortado' || estadoJob === 'interrompido') {
    base.push({
      chave: '__fim',
      tipo: 'aviso',
      rotulo: 'Importação',
      selo: 'Interrompida',
      seloVariant: 'aviso',
    });
  } else if (estadoJob === 'erro') {
    const detalhe = Array.isArray(resumo?.erros)
      ? resumo.erros.find((item) => item?.erro || item?.mensagem)
      : null;
    const mensagem = detalhe?.erro || detalhe?.mensagem || resumo?.mensagemErro || null;
    if (mensagem && !base.some((linha) => String(linha?.resultado || linha?.texto || '').includes(mensagem))) {
      base.push({
        chave: '__erro-detalhe',
        tipo: 'erro',
        rotulo: 'Motivo',
        texto: mensagem,
      });
    }
    base.push({
      chave: '__fim',
      tipo: 'erro',
      rotulo: 'Importação',
      selo: 'Finalizada com erro',
      seloVariant: 'erro',
    });
  } else {
    const salvos = Number(resumo?.salvos) || 0;
    const duplicadas = Number(resumo?.duplicadas) || 0;
    const valores = resumo?.valores || {};
    const temFamilias = valores.servico || valores.comercio;
    const chips = [
      {
        label: `${salvos} nova${salvos === 1 ? '' : 's'} salva${salvos === 1 ? '' : 's'}`,
        variant: salvos > 0 ? 'ok' : 'erro',
      },
    ];
    if (temFamilias) {
      chips.push(
        { label: `Serviço: ${Number(valores.servico?.qtd) || 0}`, variant: 'servico' },
        { label: `Comércio: ${Number(valores.comercio?.qtd) || 0}`, variant: 'comercio' },
      );
      if (Number(valores.tomadas?.qtd) > 0) chips.push({ label: `Tomadas: ${Number(valores.tomadas.qtd)}`, variant: 'tomada' });
      if (Number(valores.canceladas?.qtd) > 0) chips.push({ label: `Canceladas: ${Number(valores.canceladas.qtd)}`, variant: 'aviso' });
    }
    chips.push({ label: `${duplicadas} já existia${duplicadas === 1 ? '' : 'm'}`, variant: 'dup' });
    const consolidadas = Number(resumo?.representacoesConsolidadas) || 0;
    if (consolidadas > 0) {
      chips.push({
        label: `${consolidadas} representaç${consolidadas === 1 ? 'ão consolidada' : 'ões consolidadas'}`,
        variant: 'aviso',
      });
    }
    base.push({
      chave: '__fim',
      tipo: 'ok',
      rotulo: 'Importação concluída',
      chips,
      icone: 'ok',
    });
  }
  return base;
}

/** Log cronológico (mais recente no final); HR entre janelas de 2 meses. */
export function LogSieg({ linhas, rodando, logRef }) {
  const lista = Array.isArray(linhas) ? linhas : [];
  const internaRef = useRef(null);
  const pinBottomRef = useRef(true);
  const setRefs = (node) => {
    internaRef.current = node;
    if (typeof logRef === 'function') logRef(node);
    else if (logRef) logRef.current = node;
  };

  const ativaChave = rodando
    ? [...lista].reverse().find((l) => l.estado === 'procurando')?.chave
    : null;

  const nodes = [];
  const ocorrenciasPorChave = new Map();
  let lastJanela = null;
  lista.forEach((l, i) => {
    const chaveBase = String(l?.chave || l?.t || 'linha');
    const ocorrencia = ocorrenciasPorChave.get(chaveBase) || 0;
    ocorrenciasPorChave.set(chaveBase, ocorrencia + 1);
    const jKey = l?.periodo?.inicio && l?.periodo?.fim
      ? `${l.periodo.inicio}|${l.periodo.fim}`
      : null;
    if (jKey && lastJanela && jKey !== lastJanela) {
      nodes.push(
        <hr
          key={`sep-${lastJanela}-${jKey}-${i}`}
          className="sieg-log__hr"
          aria-hidden="true"
        />,
      );
    }
    if (jKey) lastJanela = jKey;
    nodes.push(
      <LinhaLogSieg
        key={`${chaveBase}#${ocorrencia}`}
        linha={l}
        ativa={!!(l.chave && l.chave === ativaChave)}
      />,
    );
  });

  function onScrollLog() {
    const el = internaRef.current;
    if (!el) return;
    const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinBottomRef.current = distBottom < 48;
  }

  useEffect(() => {
    const el = internaRef.current;
    if (!el || !pinBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [lista.length, ativaChave, rodando]);

  return (
    <div
      className="sieg-log ui-scroll-y"
      role="log"
      aria-live="polite"
      ref={setRefs}
      onScroll={onScrollLog}
    >
      {nodes.length ? nodes : (
        <p className="sieg-log__linha sieg-log__linha--info">Aguardando a SIEG responder…</p>
      )}
    </div>
  );
}

function fmtBRL(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function CardValorSieg({ label, bucket, variant }) {
  const qtd = bucket?.qtd ?? 0;
  const total = bucket?.total ?? 0;
  if (!qtd && !total) return null;
  return (
    <span className={`sieg-metrica sieg-metrica--valor sieg-metrica--${variant || 'neutro'}`}>
      <strong className="sieg-metrica__n">{fmtBRL(total)}</strong>
      <span className="sieg-metrica__l">
        {label}
        {qtd ? ` · ${qtd}` : ''}
      </span>
    </span>
  );
}

/**
 * Quantas janelas de 2 meses o período vai gerar — espelha `fatiarJanelas`
 * do backend só para avisar o custo antes de disparar.
 */
function contarJanelas(inicio, fim) {
  const ini = new Date(`${inicio}T00:00:00Z`);
  const end = new Date(`${fim}T00:00:00Z`);
  if (Number.isNaN(ini.getTime()) || Number.isNaN(end.getTime()) || ini > end) return 0;
  let n = 0;
  const cursor = new Date(ini);
  while (cursor <= end) {
    cursor.setUTCMonth(cursor.getUTCMonth() + 2);
    n += 1;
    if (n > 240) break;
  }
  return n;
}

/** Atalhos rápidos + RBT12 (12 meses fechados antes do mês atual) + anos. */
const MESES_CURTO = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function periodoDoMes(ano, mes0) {
  const d = new Date(ano, mes0, 1);
  return { inicio: primeiroDiaMes(d), fim: ultimoDiaMes(d) };
}

/** RBT12 pronto: 12 competências fechadas anteriores ao mês corrente (ex.: em ago/26 → ago/25–jul/26). */
function periodoRbt12(hoje) {
  const fimRef = new Date(hoje.getFullYear(), hoje.getMonth(), 0); // último dia do mês passado
  const iniRef = new Date(hoje.getFullYear(), hoje.getMonth() - 12, 1);
  return { inicio: primeiroDiaMes(iniRef), fim: ultimoDiaMes(fimRef) };
}

/** Ano civil: se for o ano corrente, só até o fim do mês atual (sem meses futuros). */
function periodoAno(ano, hoje) {
  const y = Number(ano);
  const inicio = `${y}-01-01`;
  if (y < hoje.getFullYear()) {
    return { inicio, fim: `${y}-12-31` };
  }
  if (y > hoje.getFullYear()) {
    // Ano futuro: não há o que puxar “para trás” — fica só jan (vazio na prática).
    return { inicio, fim: `${y}-01-31` };
  }
  return { inicio, fim: ultimoDiaMes(hoje) };
}

function presetsRapidos(hoje) {
  const mesAtual = periodoDoMes(hoje.getFullYear(), hoje.getMonth());
  const ant = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  const mesPassado = periodoDoMes(ant.getFullYear(), ant.getMonth());
  const rbt12 = periodoRbt12(hoje);
  const ano2025 = periodoAno(2025, hoje);
  const ano2026 = periodoAno(2026, hoje);
  return {
    atalhos: [
      { id: 'atual', label: 'Este mês', ...mesAtual },
      { id: 'passado', label: 'Mês passado', ...mesPassado },
      {
        id: 'rbt12',
        label: 'RBT12',
        title: `${brData(rbt12.inicio)} a ${brData(rbt12.fim)}`,
        destaque: true,
        ...rbt12,
      },
    ],
    anos: [
      {
        id: 'ano-2025',
        label: '2025',
        title: `${brData(ano2025.inicio)} a ${brData(ano2025.fim)}`,
        ...ano2025,
      },
      {
        id: 'ano-2026',
        label: '2026',
        title: `${brData(ano2026.inicio)} a ${brData(ano2026.fim)} (até o mês atual)`,
        ...ano2026,
      },
    ],
  };
}

function mesesDoAno(ano) {
  return Array.from({ length: 12 }, (_, m) => ({
    id: `m-${ano}-${m}`,
    label: MESES_CURTO[m],
    ...periodoDoMes(ano, m),
  }));
}

/** Mês (ou qualquer faixa) intersecta o período selecionado? */
function faixaNoPeriodo(faixaInicio, faixaFim, inicio, fim) {
  if (!inicio || !fim || !faixaInicio || !faixaFim) return false;
  return faixaInicio <= fim && faixaFim >= inicio;
}

function fmtAnexosCab(anexos) {
  if (!Array.isArray(anexos) || !anexos.length) return null;
  const labels = anexos
    .map((a) => {
      if (typeof a === 'string' || typeof a === 'number') return String(a).trim();
      return String(a?.anexo || a?.codigo || a?.label || '').trim();
    })
    .filter(Boolean);
  if (!labels.length) return null;
  return `Anexo ${labels.join(' · ')}`;
}

/** Etapa curta p/ a faixa de status (datas em BR). */
function etapaStatusCurta(progresso) {
  const linhas = Array.isArray(progresso?.linhas) ? progresso.linhas : [];
  const ativa = [...linhas].reverse().find((l) => l.estado === 'procurando');
  if (ativa?.rotulo && ativa?.periodo?.inicio && ativa?.periodo?.fim) {
    return `Procurando ${ativa.rotulo} ${brData(ativa.periodo.inicio)}–${brData(ativa.periodo.fim)}`;
  }
  const raw = String(progresso?.etapa || '').trim();
  if (!raw) return 'Conectando na SIEG…';
  return raw
    .replace(/de (\d{4}-\d{2}-\d{2}) a (\d{4}-\d{2}-\d{2})/g, (_, a, b) => `${brData(a)}–${brData(b)}`)
    .replace(/\.{3}$/, '…');
}

/** Barra do salvamento único, depois que o pacote fechou. O log de cima continua o de antes. */
export function BarraSalvamentoSieg({ salvamento }) {
  if (!salvamento) return null;
  const total = Number(salvamento.total) || 0;
  const feitos = Math.min(total || Number(salvamento.feitos) || 0, Number(salvamento.feitos) || 0);
  const pct = total > 0 ? Math.min(100, Math.round((feitos / total) * 100)) : 100;
  const texto = total > 0 ? `Salvando as notas · ${feitos} de ${total}` : 'Salvando as notas';
  return (
    <div className="sieg-salvamento" aria-live="polite">
      <p className="fatsieg-lote__prog-label">{texto}</p>
      <div
        className="fatsieg-lote__prog-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={texto}
      >
        <div className="fatsieg-lote__prog-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function SiegImportModal({
  empresaId,
  empresaNome,
  empresaNumero,
  empresaRegime,
  empresaAnexos,
  onClose,
  onImportado,
  onAbrirRevisao,
  embedded = false,
}) {
  const hoje = useMemo(() => new Date(), []);
  const { atalhos, anos } = useMemo(() => presetsRapidos(hoje), [hoje]);
  const meses2025 = useMemo(() => mesesDoAno(2025), []);
  const meses2026 = useMemo(() => mesesDoAno(2026), []);
  const [inicio, setInicio] = useState(primeiroDiaMes(hoje));
  const [fim, setFim] = useState(ultimoDiaMes(hoje));
  const [tipos, setTipos] = useState(TIPOS_PADRAO);
  const [sentidos, setSentidos] = useState(['saida', 'entrada']);
  const [eventos, setEventos] = useState(true);

  // filtros · preview (opcional) · importando · fim
  const [etapa, setEtapa] = useState('filtros');
  const [erro, setErro] = useState('');
  const [previewData, setPreviewData] = useState(null);
  const [resumo, setResumo] = useState(null);
  const [jobId, setJobId] = useState(null);
  /** Clique em Parar já aceito pelo servidor: a tela mostra a parada até o job encerrar. */
  const [parando, setParando] = useState(false);
  const [progresso, setProgresso] = useState(null);
  const [agoraMs, setAgoraMs] = useState(() => Date.now());
  /** Competências AAAAMM já no faturamento (check nos meses). */
  const [compsImportadas, setCompsImportadas] = useState(() => new Set());
  /** Continuar × Descartar quando Baixar com sessão viva. */
  const [conflitoSessao, setConflitoSessao] = useState(null);
  /**
   * Log da 1ª importação (sem o selo final) + separador `__correcao`.
   * Mantido ao reimportar o que faltou — refresh/SPA não perde o histórico.
   */
  const [linhasLogBase, setLinhasLogBase] = useState([]);
  /** Lista de sessões em sieg_audit_passo. */
  const [historicoJobs, setHistoricoJobs] = useState([]);
  const [historicoCarregando, setHistoricoCarregando] = useState(false);
  /** true = tela de resultado veio da auditoria (não da sessão SPA). */
  const [lendoHistorico, setLendoHistorico] = useState(false);
  const timerRef = useRef(null);
  const logRef = useRef(null);
  const slug = useMemo(() => slugTenantSiegUnit(), []);
  const snapRef = useRef({});
  /** false no unmount — para o poll do front sem abortar o job no backend. */
  const aliveRef = useRef(true);
  /** jobId atualmente polled — liberar no unmount p/ SiegJobWatcher. */
  const pollJobRef = useRef(null);
  const empresaIdRef = useRef(empresaId);
  empresaIdRef.current = empresaId;

  async function carregarCompetenciasImportadas() {
    if (!empresaId) return;
    try {
      const data = await contabilService.getFaturamentoMes(empresaId, 'todos', 'todos');
      const set = new Set();
      for (const n of [...(data?.notas || []), ...(data?.tomadas || [])]) {
        const c = String(n.competencia || '').replace(/\D/g, '').slice(0, 6);
        if (c.length === 6) set.add(c);
      }
      for (const z of data?.importacoesZeradas || []) {
        const c = String(z.competencia || '').replace(/\D/g, '').slice(0, 6);
        if (c.length === 6) set.add(c);
      }
      setCompsImportadas(set);
    } catch {
      /* preview de meses importados é opcional */
    }
  }

  useEffect(() => { carregarCompetenciasImportadas(); }, [empresaId]);

  useEffect(() => {
    if (etapa === 'fim') carregarCompetenciasImportadas();
  }, [etapa]);

  // Relógio só enquanto importa — para “decorrido / resta”.
  useEffect(() => {
    if (etapa !== 'importando') return undefined;
    setAgoraMs(Date.now());
    const id = setInterval(() => setAgoraMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [etapa]);

  // Snapshot p/ flush no unmount + persistência.
  useEffect(() => {
    snapRef.current = {
      slug,
      etapa,
      jobId,
      empresaId,
      empresaNome,
      inicio,
      fim,
      tipos,
      sentidos,
      eventos,
      progresso,
      resumo,
      linhasLogBase,
    };
  }, [slug, etapa, jobId, empresaId, empresaNome, inicio, fim, tipos, sentidos, eventos, progresso, resumo, linhasLogBase]);

  // Persistir enquanto importando OU na tela de resultado (até Novo período).
  useEffect(() => {
    if (!empresaId) return;
    if (etapa === 'importando' && jobId) {
      salvarSiegUnitSessao(slug, empresaId, {
        etapa: 'importando',
        jobId,
        iniciadoEm: progresso?.iniciadoEm || Date.now(),
        pedido: {
          inicio, fim, tipos, sentidos, eventos,
          correcao: linhasLogBase.length > 0,
        },
        progresso,
        linhasBaseCorrecao: linhasLogBase,
        empresaNome: empresaNome || `Empresa #${empresaId}`,
      });
      return;
    }
    if (etapa === 'fim' && resumo && !lendoHistorico) {
      salvarSiegUnitSessao(slug, empresaId, {
        etapa: 'concluido',
        jobId,
        jobEstado: progresso?.estado || 'concluido',
        iniciadoEm: progresso?.iniciadoEm || Date.now(),
        pedido: {
          inicio, fim, tipos, sentidos, eventos,
          correcao: linhasLogBase.length > 0,
        },
        progresso,
        resumo,
        linhas: progresso?.linhas || [],
        linhasBaseCorrecao: linhasLogBase,
        empresaNome: empresaNome || `Empresa #${empresaId}`,
      });
    }
  }, [etapa, jobId, empresaId, empresaNome, slug, inicio, fim, tipos, sentidos, eventos, progresso, resumo, linhasLogBase, lendoHistorico]);

  // beforeunload só com importando (fecha aba / F5).
  useEffect(() => {
    if (etapa !== 'importando') return undefined;
    const onBeforeUnload = (e) => {
      const s = snapRef.current;
      if (s.etapa === 'importando' && s.jobId && s.empresaId) {
        salvarSiegUnitSessao(slug, s.empresaId, {
          etapa: 'importando',
          jobId: s.jobId,
          iniciadoEm: s.progresso?.iniciadoEm || Date.now(),
          pedido: {
            inicio: s.inicio,
            fim: s.fim,
            tipos: s.tipos,
            sentidos: s.sentidos,
            eventos: s.eventos,
          },
          progresso: s.progresso,
          empresaNome: s.empresaNome || `Empresa #${s.empresaId}`,
        });
      }
      e.preventDefault();
      e.returnValue = 'Importação SIEG em andamento.';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [etapa, slug]);

  function pararPoll() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function acompanhar(id, eid = empresaId) {
    pararPoll();
    registrarPollSiegJob(id);
    pollJobRef.current = id;
    const poll = async () => {
      if (!aliveRef.current || empresaIdRef.current !== eid) return;
      try {
        const p = await contabilService.progressoSieg(eid, id);
        if (!aliveRef.current || empresaIdRef.current !== eid) return;
        setProgresso(p);
        if (p.estado !== 'rodando') {
          pararPoll();
          liberarPollSiegJob(id);
          if (pollJobRef.current === id) pollJobRef.current = null;
          const resumoFinal = p.resumo || p;
          const baseLog = Array.isArray(snapRef.current.linhasLogBase)
            ? snapRef.current.linhasLogBase
            : [];
          const linhasMescladas = baseLog.length
            ? [...baseLog, ...(p.linhas || [])]
            : (p.linhas || []);
          setLinhasLogBase([]);
          setProgresso({ ...p, linhas: linhasMescladas });
          salvarSiegUnitSessao(slug, eid, {
            etapa: 'concluido',
            jobId: id,
            jobEstado: p.estado || 'concluido',
            iniciadoEm: p.iniciadoEm || Date.now(),
            pedido: {
              inicio: snapRef.current.inicio,
              fim: snapRef.current.fim,
              tipos: snapRef.current.tipos,
              sentidos: snapRef.current.sentidos,
              eventos: snapRef.current.eventos,
              correcao: baseLog.length > 0,
            },
            progresso: { ...p, linhas: linhasMescladas },
            resumo: resumoFinal,
            linhas: linhasMescladas,
            linhasBaseCorrecao: [],
            empresaNome: empresaNome || `Empresa #${eid}`,
          });
          notificarFimSieg({
            jobId: id,
            empresaNome: empresaNome || `Empresa #${eid}`,
            resumo: resumoFinal,
            estado: p.estado,
          });
          setResumo(resumoFinal);
          setEtapa('fim');
          onImportado?.(p);
        }
      } catch (e) {
        if (!aliveRef.current || empresaIdRef.current !== eid) return;
        pararPoll();
        liberarPollSiegJob(id);
        if (pollJobRef.current === id) pollJobRef.current = null;
        if (e?.status === 404) {
          limparSiegUnitSessao(slug, eid);
          notificarFimSieg({
            jobId: id,
            empresaNome: empresaNome || `Empresa #${eid}`,
            resumo: {},
            estado: '404',
          });
          setErro('Servidor reiniciou ou a sessão do job foi perdida. As notas já gravadas permanecem — monte o pedido de novo se precisar.');
          setJobId(null);
          setProgresso(null);
          setEtapa('filtros');
          return;
        }
        setErro(e.message || 'Perdi o acompanhamento da importação.');
        setEtapa('filtros');
      }
    };
    poll();
    timerRef.current = setInterval(poll, 2000);
  }

  function aplicarSessaoUnit(sessao) {
    const pedido = sessao.pedido || {};
    if (pedido.inicio) setInicio(pedido.inicio);
    if (pedido.fim) setFim(pedido.fim);
    if (Array.isArray(pedido.tipos) && pedido.tipos.length) setTipos(pedido.tipos);
    if (Array.isArray(pedido.sentidos) && pedido.sentidos.length) setSentidos(pedido.sentidos);
    setEventos(!!pedido.eventos);
    setConflitoSessao(null);
    setErro('');
    setPreviewData(null);

    if (sessaoUnitConcluida(sessao)) {
      setJobId(sessao.jobId || null);
      // Sessão já grava log mesclado (base + correção). Não duplicar base no state.
      setLinhasLogBase([]);
      setProgresso({
        ...enxugarProgressoUnit(sessao.progresso),
        linhas: Array.isArray(sessao.linhas) ? sessao.linhas : [],
        estado: sessao.jobEstado || 'concluido',
        iniciadoEm: Number(sessao.iniciadoEm) || Number(sessao.progresso?.iniciadoEm) || Date.now(),
      });
      setResumo(sessao.resumo);
      setEtapa('fim');
      return;
    }

    if (!sessaoUnitEmAndamento(sessao)) return;
    setJobId(sessao.jobId);
    setLinhasLogBase(
      Array.isArray(sessao.linhasBaseCorrecao) ? sessao.linhasBaseCorrecao : [],
    );
    setProgresso({
      ...enxugarProgressoUnit(sessao.progresso),
      linhas: [],
      estado: 'rodando',
      iniciadoEm: Number(sessao.iniciadoEm) || Number(sessao.progresso?.iniciadoEm) || Date.now(),
    });
    setResumo(null);
    setEtapa('importando');
    acompanhar(sessao.jobId, String(sessao.empresaId || empresaId));
  }

  function resetParaFiltros() {
    pararPoll();
    setEtapa('filtros');
    setJobId(null);
    setProgresso(null);
    setResumo(null);
    setPreviewData(null);
    setErro('');
    setConflitoSessao(null);
    setLinhasLogBase([]);
    setLendoHistorico(false);
    setHistoricoJobs([]);
  }

  // Hidratar / trocar empresa: reanexa se sessão viva; não aborta job anterior.
  useEffect(() => {
    aliveRef.current = true;
    pararPoll();
    if (!empresaId) {
      resetParaFiltros();
      return undefined;
    }
    const sessao = lerSiegUnitSessao(slug, empresaId);
    if (sessao) {
      aplicarSessaoUnit(sessao);
    } else {
      resetParaFiltros();
    }
    return () => {
      aliveRef.current = false;
      pararPoll();
      const s = snapRef.current;
      if (s.jobId) liberarPollSiegJob(s.jobId);
      if (pollJobRef.current) {
        liberarPollSiegJob(pollJobRef.current);
        pollJobRef.current = null;
      }
      if (s.etapa === 'importando' && s.jobId && s.empresaId) {
        salvarSiegUnitSessao(slug, s.empresaId, {
          etapa: 'importando',
          jobId: s.jobId,
          iniciadoEm: s.progresso?.iniciadoEm || Date.now(),
          pedido: {
            inicio: s.inicio,
            fim: s.fim,
            tipos: s.tipos,
            sentidos: s.sentidos,
            eventos: s.eventos,
          },
          progresso: s.progresso,
          empresaNome: s.empresaNome || `Empresa #${s.empresaId}`,
        });
      } else if (s.etapa === 'fim' && s.empresaId && s.resumo) {
        salvarSiegUnitSessao(slug, s.empresaId, {
          etapa: 'concluido',
          jobId: s.jobId,
          jobEstado: s.progresso?.estado || 'concluido',
          iniciadoEm: s.progresso?.iniciadoEm || Date.now(),
          pedido: {
            inicio: s.inicio,
            fim: s.fim,
            tipos: s.tipos,
            sentidos: s.sentidos,
            eventos: s.eventos,
          },
          progresso: s.progresso,
          resumo: s.resumo,
          linhas: s.progresso?.linhas || [],
          empresaNome: s.empresaNome || `Empresa #${s.empresaId}`,
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hidrata por empresaId
  }, [empresaId, slug]);

  function alternar(lista, setLista, valor) {
    setLista(lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor]);
  }

  function aplicarPeriodo(p) {
    setInicio(p.inicio);
    setFim(p.fim);
    setPreviewData(null);
  }

  function validarPedido() {
    if (!sentidos.length) { setErro('Escolha ao menos emitidas ou recebidas.'); return false; }
    if (!tipos.length) { setErro('Escolha ao menos um tipo de documento.'); return false; }
    if (!inicio || !fim || inicio > fim) { setErro('Informe um período válido.'); return false; }
    return true;
  }

  /** Opcional — só conta no Cofre (não baixa). */
  async function soVerQuantos() {
    setErro('');
    if (!validarPedido()) return;
    setEtapa('consultando');
    try {
      const data = await contabilService.previewSieg(empresaId, { inicio, fim, sentidos });
      setPreviewData(data);
      setEtapa('preview');
    } catch (e) {
      setErro(e.message || 'Erro ao consultar o Cofre SIEG.');
      setEtapa('filtros');
    }
  }

  async function iniciarImportacaoNova(opts = {}) {
    const pedido = {
      inicio: opts.inicio ?? inicio,
      fim: opts.fim ?? fim,
      tipos: opts.tipos ?? tipos,
      sentidos: opts.sentidos ?? sentidos,
      eventos: opts.eventos ?? eventos,
      correcao: !!opts.correcao,
    };
    if (opts.inicio) setInicio(opts.inicio);
    if (opts.fim) setFim(opts.fim);
    if (opts.tipos) setTipos(opts.tipos);
    if (opts.sentidos) setSentidos(opts.sentidos);

    setEtapa('importando');
    setProgresso(null);
    setResumo(null);
    setConflitoSessao(null);
    try {
      const { jobId: id } = await contabilService.importarSieg(empresaId, {
        inicio: pedido.inicio,
        fim: pedido.fim,
        tipos: pedido.tipos,
        sentidos: pedido.sentidos,
        eventos: pedido.eventos,
      });
      setJobId(id);
      const baseLog = Array.isArray(opts.linhasBase) ? opts.linhasBase : [];
      if (baseLog.length) setLinhasLogBase(baseLog);
      else if (!opts.correcao) setLinhasLogBase([]);
      salvarSiegUnitSessao(slug, empresaId, {
        etapa: 'importando',
        jobId: id,
        iniciadoEm: Date.now(),
        pedido,
        progresso: { estado: 'rodando', baixados: 0, salvos: 0, falhas: 0 },
        linhasBaseCorrecao: baseLog,
        empresaNome: empresaNome || `Empresa #${empresaId}`,
      });
      acompanhar(id);
    } catch (e) {
      limparSiegUnitSessao(slug, empresaId);
      setErro(e.message || 'Erro ao importar do Cofre SIEG.');
      setEtapa(previewData ? 'preview' : 'filtros');
    }
  }

  async function baixarEGravar() {
    setErro('');
    if (!validarPedido()) return;
    if (temSiegUnitSessaoViva(slug, empresaId) && etapa !== 'importando') {
      const sessao = lerSiegUnitSessao(slug, empresaId);
      if (sessao) {
        setConflitoSessao(sessao);
        return;
      }
    }
    await iniciarImportacaoNova();
  }

  /**
   * Reimporta só o que o gate marcou (janela × tipo × sentido).
   * Mantém o log da 1ª importação + linha "Correção".
   */
  async function reimportarOQueFaltou(divergencias) {
    setErro('');
    const pedido = pedidoDasDivergencias(divergencias);
    if (!pedido) {
      setErro('Não consegui montar o período da divergência. Informe as datas manualmente.');
      return;
    }
    const logAtual = linhasLogComFim(progresso?.linhas, progresso?.estado, resumo)
      .filter((l) => String(l?.chave || '') !== '__fim');
    const base = [...logAtual, linhaLogCorrecao(pedido)];
    setLendoHistorico(false);
    await iniciarImportacaoNova({
      ...pedido,
      eventos,
      correcao: true,
      linhasBase: base,
    });
  }

  async function abrirHistoricoImportacoes() {
    if (!empresaId || ocupado) return;
    setErro('');
    setHistoricoCarregando(true);
    setEtapa('historico');
    setLendoHistorico(false);
    try {
      const data = await contabilService.auditoriaSieg(empresaId, { limite: 40 });
      setHistoricoJobs(Array.isArray(data?.jobs) ? data.jobs : []);
    } catch (e) {
      setHistoricoJobs([]);
      setErro(e.message || 'Não consegui carregar os logs de importação.');
    } finally {
      setHistoricoCarregando(false);
    }
  }

  async function abrirSessaoDoHistorico(jobId) {
    if (!empresaId || !jobId) return;
    setErro('');
    setHistoricoCarregando(true);
    try {
      const data = await contabilService.auditoriaSieg(empresaId, { jobId, limite: 2000 });
      const tela = data?.tela;
      if (!tela?.resumo) {
        setErro('Sessão sem dados suficientes para reabrir.');
        return;
      }
      const ped = tela.pedido || {};
      if (ped.inicio) setInicio(ped.inicio);
      if (ped.fim) setFim(ped.fim);
      if (Array.isArray(ped.tipos) && ped.tipos.length) setTipos(ped.tipos);
      if (Array.isArray(ped.sentidos) && ped.sentidos.length) setSentidos(ped.sentidos);
      setEventos(ped.eventos !== false);
      setLinhasLogBase([]);
      setJobId(tela.jobId || jobId);
      setProgresso({
        estado: tela.resumo?.abortado ? 'abortado' : 'concluido',
        linhas: Array.isArray(tela.linhas) ? tela.linhas : [],
        baixados: tela.resumo?.baixados ?? 0,
        salvos: tela.resumo?.salvos ?? 0,
        falhas: tela.resumo?.falhas ?? 0,
        iniciadoEm: tela.iniciadoEm ? new Date(tela.iniciadoEm).getTime() : Date.now(),
      });
      setResumo(tela.resumo);
      setLendoHistorico(true);
      setEtapa('fim');
      // Não grava sessão SPA — é só leitura da auditoria.
    } catch (e) {
      setErro(e.message || 'Erro ao abrir a sessão.');
    } finally {
      setHistoricoCarregando(false);
    }
  }

  function voltarListaHistorico() {
    setLendoHistorico(false);
    setResumo(null);
    setProgresso(null);
    setJobId(null);
    abrirHistoricoImportacoes();
  }

  function continuarSessaoConflito() {
    if (!conflitoSessao) return;
    aplicarSessaoUnit(conflitoSessao);
  }

  async function descartarSessaoConflito() {
    const antiga = conflitoSessao;
    setConflitoSessao(null);
    if (antiga?.jobId) {
      try {
        await contabilService.abortarSieg(empresaId, antiga.jobId);
      } catch { /* job pode já ter acabado */ }
    }
    limparSiegUnitSessao(slug, empresaId);
    await iniciarImportacaoNova();
  }

  // A parada vale só para o job em andamento.
  useEffect(() => {
    if (etapa !== 'importando') setParando(false);
  }, [etapa, jobId]);

  async function parar() {
    if (!jobId || parando) return;
    setParando(true);
    try {
      await contabilService.abortarSieg(empresaId, jobId);
      notificarToast('Parada solicitada. A importação termina a página atual e para.', 'sucesso');
      // poll leva a fim / abortado e limpa sessão
    } catch (e) {
      setParando(false);
      setErro(e.message || 'Não consegui interromper.');
      notificarToast(e.message || 'Não consegui interromper a importação.', 'erro');
    }
  }

  // Também reconhece a parada pedida em outra aba (o servidor troca a etapa do job).
  const paradaEmCurso = etapa === 'importando'
    && (parando || /^Interrompendo/i.test(String(progresso?.etapa || '')));
  const ocupado = etapa === 'consultando' || etapa === 'importando' || historicoCarregando;
  const janelas = contarJanelas(inicio, fim);
  const estPedido = estimarTempoSieg({
    janelas,
    nSentidos: sentidos.length,
    nTipos: tipos.length,
    notas: previewData?.noCofre || 0,
  });
  const estRodando = progresso?.estimadoSegundos
    ? {
      segundos: progresso.estimadoSegundos,
      minutos: Math.max(1, Math.ceil(progresso.estimadoSegundos / 60)),
      chamadas: progresso.estimadoChamadas,
    }
    : estPedido;
  const decorridoSeg = progresso?.iniciadoEm
    ? Math.max(0, Math.floor((agoraMs - progresso.iniciadoEm) / 1000))
    : 0;
  const restaSeg = Math.max(0, (estRodando.segundos || 0) - decorridoSeg);
  const jaExistiam = resumo
    ? (resumo.duplicadas ?? 0)
    : 0;
  const falhasResumo = resumo?.falhas ?? 0;
  const pendenciaSieg = resumo?.pendencia
    && ((resumo.pendencia.notas?.length || 0) + (resumo.pendencia.erros?.length || 0)) > 0
    ? {
      revisaoId: resumo.pendencia.revisaoId,
      notas: resumo.pendencia.notas || [],
      erros: resumo.pendencia.erros || [],
      competenciasParciais: resumo.pendencia.competenciasParciais || [],
    }
    : null;
  const valores = resumo?.valores || null;
  const temValores = !!(valores && (
    valores.receita?.qtd
    || valores.comercio?.qtd
    || valores.servico?.qtd
    || valores.tomadas?.qtd
    || valores.canceladas?.qtd
    || valores.entrada?.qtd
    || valores.foraFat?.qtd
  ));
  const anexosCab = fmtAnexosCab(empresaAnexos);

  /** Log na tela: base (1ª importação + “Correção”) + linhas do job atual. */
  const linhasLogTela = useMemo(() => {
    const job = Array.isArray(progresso?.linhas) ? progresso.linhas : [];
    const base = Array.isArray(linhasLogBase) ? linhasLogBase : [];
    if (etapa === 'fim') {
      return linhasLogComFim(job, progresso?.estado, resumo);
    }
    if (etapa === 'importando') {
      return base.length ? [...base, ...job] : job;
    }
    return job;
  }, [etapa, progresso?.linhas, progresso?.estado, resumo, linhasLogBase]);

  const shell = (
      <>
        {!embedded && (
          <button
            type="button"
            className="fat-modal__close fat-modal__close--corner"
            onClick={onClose}
            disabled={etapa === 'importando'}
            aria-label="Fechar"
          >
            ×
          </button>
        )}
        <div className={embedded ? 'fatsieg-unit__head' : 'fat-modal__header fat-modal__header--import'}>
          {!embedded && (
            <h3 id="sieg-modal-title" className="fat-modal__title">Importar do Cofre SIEG</h3>
          )}
          <p className="sieg-cab" aria-label="Empresa">
            <span className="sieg-cab__badge sieg-cab__badge--nome">
              {empresaNome || `Empresa #${empresaId}`}
            </span>
            {empresaNumero ? (
              <>
                <span className="sieg-cab__pipe" aria-hidden="true">|</span>
                <span className="sieg-cab__badge">nº {empresaNumero}</span>
              </>
            ) : null}
            {empresaRegime ? (
              <>
                <span className="sieg-cab__pipe" aria-hidden="true">|</span>
                <span className="sieg-cab__badge">{empresaRegime}</span>
              </>
            ) : null}
            {anexosCab ? (
              <>
                <span className="sieg-cab__pipe" aria-hidden="true">|</span>
                <span className="sieg-cab__badge">{anexosCab}</span>
              </>
            ) : null}
            {(etapa === 'importando' || etapa === 'fim' || etapa === 'preview') ? (
              <>
                <span className="sieg-cab__pipe" aria-hidden="true">|</span>
                <span className="sieg-cab__badge sieg-cab__badge--periodo">
                  <span className="sieg-cab__data">{brData(inicio)}</span>
                  <span className="sieg-cab__ate">até</span>
                  <span className="sieg-cab__data">{brData(fim)}</span>
                  {janelas > 1 ? <span className="sieg-cab__extra">{janelas} janelas</span> : null}
                </span>
                {etapa === 'importando' ? (
                  <span className="sieg-cab__badge sieg-cab__badge--tempo" aria-live="polite">
                    Decorrido {fmtDuracao(decorridoSeg)}
                    {estRodando.segundos > 0 ? (
                      <> · resta ~{fmtDuracao(restaSeg)} ({tempoLegivel(estRodando.minutos)})</>
                    ) : null}
                  </span>
                ) : null}
              </>
            ) : null}
            {empresaId && etapa !== 'importando' ? (
              <>
                <span className="sieg-cab__pipe" aria-hidden="true">|</span>
                <button
                  type="button"
                  className="sieg-cab__btn-log"
                  onClick={abrirHistoricoImportacoes}
                  disabled={historicoCarregando}
                  title="Sessões gravadas no banco — reabrir como no fim da importação"
                >
                  {etapa === 'historico' ? 'Logs · lista' : 'Logs de importação'}
                </button>
              </>
            ) : null}
            {lendoHistorico ? (
              <span className="sieg-cab__badge sieg-cab__badge--hist">histórico</span>
            ) : null}
          </p>
        </div>

        <div className={embedded ? 'fatsieg-unit__body ui-scroll-y' : 'fat-modal__body ui-scroll-y'}>
          {erro && <div className="sieg-alerta sieg-alerta--erro" role="alert">{erro}</div>}

          {conflitoSessao ? (
            <div className="fatsieg-lote__conflito" role="alertdialog" aria-label="Importação SIEG em andamento">
              <p className="fatsieg-lote__conflito-txt">
                Há uma importação SIEG em andamento nesta empresa. Continuar de onde parou ou descartar e recomeçar?
              </p>
              <div className="fatsieg-lote__conflito-acoes" style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="ui-btn-primary" onClick={continuarSessaoConflito}>
                  Continuar
                </button>
                <button type="button" className="ui-btn-ghost" onClick={descartarSessaoConflito}>
                  Descartar e recomeçar
                </button>
              </div>
            </div>
          ) : null}

          {etapa === 'historico' && (
            <div className="sieg-historico">
              <p className="sieg-ajuda" style={{ marginTop: 0 }}>
                Cada importação fica gravada no banco. Abra uma sessão para ver o log como no fim da importação
                — mesmo depois de <strong>Novo período</strong>.
              </p>
              {historicoCarregando ? (
                <p className="sieg-ajuda">Carregando…</p>
              ) : !historicoJobs.length ? (
                <p className="sieg-ajuda">Nenhuma importação SIEG gravada nesta empresa ainda.</p>
              ) : (
                <ul className="sieg-historico-lista">
                  {historicoJobs.map((j) => {
                    const per = j.periodo;
                    const labelPer = per?.inicio && per?.fim
                      ? `${brData(per.inicio)} → ${brData(per.fim)}`
                      : 'período —';
                    const nums = [];
                    if (j.baixados != null) nums.push(`${j.baixados} baix.`);
                    if (j.salvos != null) nums.push(`${j.salvos} entraram`);
                    if (j.falhas) nums.push(`${j.falhas} falha(s)`);
                    if (j.temDivergencia) nums.push('divergência');
                    return (
                      <li key={j.jobId} className="sieg-historico-item">
                        <button
                          type="button"
                          className="sieg-historico-item__btn"
                          onClick={() => abrirSessaoDoHistorico(j.jobId)}
                          disabled={historicoCarregando}
                        >
                          <span className="sieg-historico-item__quando">{brQuando(j.ultimoEm || j.iniciadoEm)}</span>
                          <span className="sieg-historico-item__per">{labelPer}</span>
                          <span className="sieg-historico-item__meta">
                            {j.modo === 'preview' ? 'preview' : 'importação'}
                            {nums.length ? ` · ${nums.join(' · ')}` : ''}
                            {j.tudoOk === false ? ' · com falha' : ''}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {(etapa === 'filtros' || etapa === 'consultando') && (
            <div className="sieg-form">
              <div className="sieg-linha">
                <div className="sieg-linha__campos sieg-periodo">
                  <div className="sieg-periodo__bloco sieg-periodo__bloco--atalhos-ano">
                    <span className="sieg-periodo__label">Atalhos</span>
                    <div className="sieg-presets" role="group" aria-label="Atalhos de período">
                      {atalhos.map((p) => {
                        const ativo = p.inicio === inicio && p.fim === fim;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            title={p.title || undefined}
                            className={`sieg-preset${ativo ? ' sieg-preset--ativo' : ''}${p.destaque ? ' sieg-preset--rbt' : ''}`}
                            onClick={() => aplicarPeriodo(p)}
                            disabled={ocupado}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                    <span className="sieg-periodo__sep" aria-hidden="true" />
                    <span className="sieg-periodo__label">Ano inteiro</span>
                    <div className="sieg-presets" role="group" aria-label="Ano inteiro">
                      {anos.map((p) => {
                        const ativo = p.inicio === inicio && p.fim === fim;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`sieg-preset sieg-preset--ano${ativo ? ' sieg-preset--ativo' : ''}`}
                            onClick={() => aplicarPeriodo(p)}
                            disabled={ocupado}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="sieg-periodo__bloco">
                    <span className="sieg-periodo__label">Mês a mês</span>
                    <div className="sieg-meses-grid">
                      {[
                        { ano: 2025, meses: meses2025 },
                        { ano: 2026, meses: meses2026 },
                      ].map(({ ano, meses }) => {
                        const noPeriodo = meses.filter((p) => faixaNoPeriodo(p.inicio, p.fim, inicio, fim));
                        const painelAtivo = noPeriodo.length > 0;
                        return (
                          <div
                            key={ano}
                            className={`sieg-meses-painel${painelAtivo ? ' sieg-meses-painel--no-periodo' : ''}`}
                          >
                            <div className="sieg-meses-painel__cab">
                              <span>{ano}</span>
                              {painelAtivo && (
                                <span className="sieg-meses-painel__qtd">
                                  {noPeriodo.length} mês{noPeriodo.length === 1 ? '' : 'es'}
                                </span>
                              )}
                            </div>
                            <div className="sieg-meses-painel__grade" role="group" aria-label={`Meses de ${ano}`}>
                              {meses.map((p) => {
                                const exato = p.inicio === inicio && p.fim === fim;
                                const coberto = !exato && faixaNoPeriodo(p.inicio, p.fim, inicio, fim);
                                const comp = String(p.inicio || '').replace(/-/g, '').slice(0, 6);
                                const importado = compsImportadas.has(comp);
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    title={
                                      importado
                                        ? (coberto ? 'Já importado · incluído no período' : 'Já importado no faturamento')
                                        : (coberto ? 'Incluído no período selecionado' : undefined)
                                    }
                                    className={`sieg-preset sieg-preset--mes${exato ? ' sieg-preset--ativo' : ''}${coberto ? ' sieg-preset--coberto' : ''}${importado ? ' sieg-preset--importado' : ''}`}
                                    onClick={() => aplicarPeriodo(p)}
                                    disabled={ocupado}
                                  >
                                    {importado ? (
                                      <span className="sieg-preset__check" aria-label="Já importado">✓</span>
                                    ) : null}
                                    {p.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="sieg-periodo__bloco">
                    <span className="sieg-periodo__label">Datas livres</span>
                    <div className="sieg-datas">
                      <input type="date" className="ui-input" value={inicio} onChange={(e) => { setInicio(e.target.value); setPreviewData(null); }} disabled={ocupado} aria-label="Data inicial" />
                      <span className="sieg-datas__ate">até</span>
                      <input type="date" className="ui-input" value={fim} onChange={(e) => { setFim(e.target.value); setPreviewData(null); }} disabled={ocupado} aria-label="Data final" />
                    </div>
                  </div>

                  <p className="sieg-ajuda">
                    RBT12 = 12 meses fechados antes deste mês. Ano corrente vai de janeiro até o mês atual (sem futuro). Períodos longos fatiam de 2 em 2 meses.
                  </p>
                </div>
              </div>

              <div className="sieg-linha">
                <span className="sieg-linha__rotulo">Documentos</span>
                <div className="sieg-linha__campos">
                  <div className="sieg-checks">
                    {TIPOS.map((t) => (
                      <label key={t.id} className="sieg-check">
                        <input
                          type="checkbox"
                          checked={tipos.includes(t.id)}
                          onChange={() => alternar(tipos, setTipos, t.id)}
                          disabled={ocupado}
                        />
                        {t.label}
                      </label>
                    ))}
                  </div>
                  <p className="sieg-ajuda">CT-e é reconhecido, mas hoje não entra no faturamento.</p>
                </div>
              </div>

              <div className="sieg-linha">
                <span className="sieg-linha__rotulo">Quais notas</span>
                <div className="sieg-linha__campos">
                  <div className="sieg-checks">
                    <label className="sieg-check">
                      <input type="checkbox" checked={sentidos.includes('saida')} onChange={() => alternar(sentidos, setSentidos, 'saida')} disabled={ocupado} />
                      Emitidas pela empresa
                    </label>
                    <label className="sieg-check">
                      <input type="checkbox" checked={sentidos.includes('entrada')} onChange={() => alternar(sentidos, setSentidos, 'entrada')} disabled={ocupado} />
                      Recebidas (compras)
                    </label>
                    <label className="sieg-check">
                      <input type="checkbox" checked={eventos} onChange={() => setEventos(!eventos)} disabled={ocupado} />
                      Trazer cancelamentos
                    </label>
                  </div>
                </div>
              </div>

              <div className="sieg-alerta">
                <strong>Tempo estimado: {tempoLegivel(estPedido.minutos)}</strong>
                {' '}(pior caso · conta no Cofre antes e só baixa o que tem —
                {' '}{estPedido.contagens} contagem{estPedido.contagens === 1 ? '' : 'ens'} × ~{SIEG_SEG_CONTAR}s
                {' '}+ até {estPedido.baixar} download{estPedido.baixar === 1 ? '' : 's'} × ~{SIEG_SEG_POR_CHAMADA}s).
                {janelas > 1 ? ` ${janelas} janelas de até 2 meses.` : ''}
                {previewData?.noCofre
                  ? ` Volume no Cofre: ${previewData.noCofre} doc(s).`
                  : ' Sem consulta prévia: se houver muitos vazios, fica bem mais rápido.'}
                {estPedido.minutos >= 5 ? ' Não feche esta janela enquanto roda.' : ''}
              </div>
            </div>
          )}

          {etapa === 'preview' && previewData && (
            <div className="sieg-preview">
              <p className="sieg-ajuda" style={{ marginBottom: 10 }}>
                Consulta opcional — nada foi baixado ainda. Confira e clique em <strong>Baixar e gravar</strong>.
              </p>
              <div className="sieg-cards">
                <div className="sieg-card">
                  <span className="sieg-card__n">{previewData.noCofre}</span>
                  <span className="sieg-card__l">documentos no Cofre</span>
                </div>
                <div className="sieg-card">
                  <span className="sieg-card__n">{previewData.jaImportadas}</span>
                  <span className="sieg-card__l">já no sistema</span>
                </div>
                <div className="sieg-card sieg-card--destaque">
                  <span className="sieg-card__n">{previewData.estimadasNovas}</span>
                  <span className="sieg-card__l">devem entrar</span>
                </div>
              </div>

              {previewData.nfseLayoutDuplo && (
                <p className="sieg-ajuda" style={{ marginBottom: 10 }}>
                  A contagem da SIEG é de <strong>arquivos</strong>. Onde o município já
                  está no padrão nacional, a mesma NFS-e fica guardada em dois layouts
                  (nacional e municipal) e conta como 2 — o número de notas costuma ser
                  menor. O sistema grava a nota uma vez só.
                </p>
              )}

              <table className="sieg-tabela">
                <thead><tr><th>Tipo</th><th>Documentos no Cofre</th></tr></thead>
                <tbody>
                  {Object.entries(previewData.porTipo || {})
                    .filter(([, n]) => Number(n) > 0)
                    .map(([tipo, n]) => <tr key={tipo}><td>{tipo}</td><td>{n}</td></tr>)}
                </tbody>
              </table>

              <div className="sieg-alerta">
                Estimativa: <strong>{tempoLegivel(
                  estimarTempoSieg({
                    janelas: previewData.janelas || janelas,
                    nSentidos: sentidos.length,
                    nTipos: tipos.length,
                    notas: previewData.noCofre || 0,
                  }).minutos,
                )}</strong>
                {previewData.janelas > 1 && ` (${previewData.janelas} janelas de 2 meses)`}.
                {' '}Cada busca na SIEG leva ~{SIEG_SEG_POR_CHAMADA}s.
                {previewData.minutosEstimados > 5 && ' Não feche esta janela enquanto roda.'}
              </div>
            </div>
          )}

          {etapa === 'importando' && (
            <div className="sieg-rodando">
              <div className="sieg-status" aria-live="polite">
                <p className="sieg-status__linha">
                  <span className="sieg-etapa__spin" aria-hidden="true" />
                  <span className="sieg-status__titulo">
                    {paradaEmCurso ? 'Parando' : (progresso?.salvamento ? 'Salvando as notas' : 'Baixando agora')}
                  </span>
                  <span className="sieg-status__sep" aria-hidden="true">|</span>
                  <span className="sieg-status__etapa">
                    {paradaEmCurso
                      ? 'Parada solicitada · terminando a página atual para interromper…'
                      : etapaStatusCurta(progresso)}
                  </span>
                </p>
              </div>

              {progresso?.estado === 'rodando' && progresso?.salvamento ? (
                <BarraSalvamentoSieg salvamento={progresso.salvamento} />
              ) : null}

              <div className="sieg-painel-fixo">
                <div className="sieg-metricas" aria-label="Contadores da importação">
                  <span className="sieg-metrica sieg-metrica--baixadas">
                    <IconSiegBaixada />
                    <strong className="sieg-metrica__n">{progresso?.baixados ?? 0}</strong>
                    <span className="sieg-metrica__l">baixadas</span>
                  </span>
                  <span className="sieg-metrica sieg-metrica--destaque sieg-metrica--entraram">
                    <IconSiegEntrou />
                    <strong className="sieg-metrica__n">{progresso?.salvos ?? 0}</strong>
                    <span className="sieg-metrica__l">entraram</span>
                  </span>
                  <span className={`sieg-metrica sieg-metrica--erros${(progresso?.falhas ?? 0) > 0 ? ' sieg-metrica--tem-erro' : ''}`}>
                    <IconSiegFalha />
                    <strong className="sieg-metrica__n">{progresso?.falhas ?? 0}</strong>
                    <span className="sieg-metrica__l">erros</span>
                  </span>
                </div>

                <LogSieg
                  linhas={linhasLogTela}
                  rodando={progresso?.estado === 'rodando'}
                  logRef={logRef}
                />
              </div>
            </div>
          )}

          {etapa === 'fim' && resumo && (
            <div className="sieg-rodando sieg-rodando--fim">
              <div className="sieg-painel-fixo">
                {temValores ? (
                  <div className="sieg-metricas sieg-metricas--linha" aria-label="Resumo e valores da importação">
                    <span className="sieg-metrica sieg-metrica--baixadas">
                      <IconSiegBaixada />
                      <strong className="sieg-metrica__n">{resumo.baixados ?? 0}</strong>
                      <span className="sieg-metrica__l">baixadas</span>
                    </span>
                    <span className="sieg-metrica sieg-metrica--destaque sieg-metrica--entraram">
                      <IconSiegEntrou />
                      <strong className="sieg-metrica__n">{resumo.salvos ?? 0}</strong>
                      <span className="sieg-metrica__l">novas salvas</span>
                    </span>
                    <span className={`sieg-metrica sieg-metrica--dup${jaExistiam > 0 ? ' sieg-metrica--tem-dup' : ''}`}>
                      <IconSiegDup />
                      <strong className="sieg-metrica__n">{jaExistiam}</strong>
                      <span className="sieg-metrica__l">já existiam</span>
                    </span>
                    <span className={`sieg-metrica sieg-metrica--erros${falhasResumo > 0 ? ' sieg-metrica--tem-erro' : ''}`}>
                      <IconSiegFalha />
                      <strong className="sieg-metrica__n">{falhasResumo}</strong>
                      <span className="sieg-metrica__l">falhas</span>
                    </span>
                    <span className="sieg-metricas__sep" aria-hidden="true">|</span>
                    <CardValorSieg label="Receita bruta" bucket={valores.receita} variant="receita" />
                    <CardValorSieg label="Comércio" bucket={valores.comercio} variant="comercio" />
                    <CardValorSieg label="Serviço" bucket={valores.servico} variant="servico" />
                    <CardValorSieg label="Tomadas" bucket={valores.tomadas} variant="tomada" />
                    <CardValorSieg label="Canceladas" bucket={valores.canceladas} variant="cancelada" />
                    <CardValorSieg label="Entrada" bucket={valores.entrada} variant="entrada" />
                    <CardValorSieg label="Fora fat" bucket={valores.foraFat} variant="fora" />
                  </div>
                ) : (
                  <div className="sieg-metricas sieg-metricas--linha" aria-label="Resumo da importação">
                    <span className="sieg-metrica sieg-metrica--baixadas">
                      <IconSiegBaixada />
                      <strong className="sieg-metrica__n">{resumo.baixados ?? 0}</strong>
                      <span className="sieg-metrica__l">baixadas</span>
                    </span>
                    <span className="sieg-metrica sieg-metrica--destaque sieg-metrica--entraram">
                      <IconSiegEntrou />
                      <strong className="sieg-metrica__n">{resumo.salvos ?? 0}</strong>
                      <span className="sieg-metrica__l">novas salvas</span>
                    </span>
                    <span className={`sieg-metrica sieg-metrica--dup${jaExistiam > 0 ? ' sieg-metrica--tem-dup' : ''}`}>
                      <IconSiegDup />
                      <strong className="sieg-metrica__n">{jaExistiam}</strong>
                      <span className="sieg-metrica__l">já existiam</span>
                    </span>
                    <span className={`sieg-metrica sieg-metrica--erros${falhasResumo > 0 ? ' sieg-metrica--tem-erro' : ''}`}>
                      <IconSiegFalha />
                      <strong className="sieg-metrica__n">{falhasResumo}</strong>
                      <span className="sieg-metrica__l">falhas</span>
                    </span>
                  </div>
                )}

                <LogSieg
                  linhas={linhasLogTela}
                  rodando={false}
                  logRef={logRef}
                />

                {jaExistiam > 0 && (
                  <p className="sieg-ajuda sieg-ajuda--fim">
                    Nota que já existia não é reimportada — a checagem é pela chave de acesso.
                    Detalhe no chip <strong>Logs</strong>.
                  </p>
                )}

                {(Number(resumo.representacoesConsolidadas) || 0) > 0 && (
                  <p className="sieg-ajuda sieg-ajuda--fim">
                    {resumo.representacoesConsolidadas} XML{Number(resumo.representacoesConsolidadas) === 1 ? '' : 's'} adicional{Number(resumo.representacoesConsolidadas) === 1 ? '' : 'is'} representava{Number(resumo.representacoesConsolidadas) === 1 ? '' : 'm'} a mesma nota em outro layout. O V2 consolidou {Number(resumo.representacoesConsolidadas) === 1 ? 'essa representação' : 'essas representações'} e gravou cada nota uma única vez.
                  </p>
                )}

                {/* Gate "pedi N × vieram N" + botão reimportar o que faltou. */}
                {Array.isArray(resumo.divergencias) && resumo.divergencias.length > 0 && (
                  <div className="sieg-erros sieg-erros--divergencia ui-scroll-y">
                    <p style={{ margin: '0 0 8px' }}>
                      <strong>Atenção:</strong> a conferência encontrou menos documentos únicos
                      do que o Cofre informou. A API pode ter repetido documentos entre páginas.
                      Tente novamente apenas se o faturamento ainda não estiver conciliado.
                    </p>
                    <ul className="sieg-divergencia-lista">
                      {resumo.divergencias.slice(0, 20).map((d, i) => (
                        <li key={i} className="sieg-divergencia-item">
                          <span className="sieg-divergencia-item__txt">
                            {d.tipo} · {d.sentido === 'entrada' ? 'recebidas' : 'emitidas'} ·{' '}
                            {d.janela}: {d.unicos ?? d.baixados} de {d.esperados} documento(s) único(s)
                            {Number(d.repetidos) > 0
                              ? ` · ${d.repetidos} arquivo(s) repetido(s) entre páginas`
                              : ''}.
                          </span>
                          <button
                            type="button"
                            className="ui-btn-ghost sieg-divergencia-item__btn"
                            onClick={() => reimportarOQueFaltou([d])}
                          >
                            Este período
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Pendência por nota não trava mais o pacote; fica na Revisão XML. */}
                {pendenciaSieg && (
                  <div className="sieg-erros sieg-erros--divergencia sieg-pendencias ui-scroll-y">
                    <p style={{ margin: '0 0 8px' }}>
                      <strong>Gravado com pendências.</strong>{' '}
                      As notas sem problema entraram no faturamento.
                      {pendenciaSieg.notas.length > 0 && ` ${pendenciaSieg.notas.length} nota${pendenciaSieg.notas.length === 1 ? '' : 's'} ficou${pendenciaSieg.notas.length === 1 ? '' : 'aram'} de fora até você resolver.`}
                      {pendenciaSieg.erros.length > 0 && ` ${pendenciaSieg.erros.length} evento${pendenciaSieg.erros.length === 1 ? '' : 's'} não pôde${pendenciaSieg.erros.length === 1 ? '' : 'ram'} ser aplicado${pendenciaSieg.erros.length === 1 ? '' : 's'}.`}
                      {pendenciaSieg.competenciasParciais.length > 0 && (
                        <> Competência parcial (PGDAS travado até resolver): {pendenciaSieg.competenciasParciais.map((c) => `${String(c).slice(4, 6)}/${String(c).slice(0, 4)}`).join(', ')}.</>
                      )}
                    </p>
                    <ul className="sieg-divergencia-lista">
                      {pendenciaSieg.notas.slice(0, 20).map((n, i) => (
                        <li key={`n-${n.chave || n.numero || i}`} className="sieg-divergencia-item">
                          <span className="sieg-divergencia-item__txt">
                            Nota {n.numero || n.chave || '—'}
                            {n.competencia ? ` (${String(n.competencia).slice(4, 6)}/${String(n.competencia).slice(0, 4)})` : ''}:{' '}
                            {n.motivos.map((m) => m.texto).join('; ')}
                            {n.motivos.find((m) => m.referencia) ? ` · nota de origem ${n.motivos.find((m) => m.referencia).referencia}` : ''}.
                          </span>
                        </li>
                      ))}
                      {pendenciaSieg.erros.slice(0, 20).map((e, i) => (
                        <li key={`e-${e.chave || i}`} className="sieg-divergencia-item">
                          <span className="sieg-divergencia-item__txt">
                            {e.texto}{e.chave ? ` · nota ${e.chave}` : ''}
                            {e.noFaturamento ? ` · no faturamento está ${e.noFaturamento}` : ''}.
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="sieg-ajuda" style={{ margin: '8px 0 0' }}>
                      Importe o mês da nota de origem e depois este mês de novo: a pendência some sozinha.
                      Ou resolva agora na revisão.
                    </p>
                    {onAbrirRevisao && (
                      <button
                        type="button"
                        className="ui-btn-ghost sieg-divergencia-item__btn"
                        onClick={() => onAbrirRevisao(pendenciaSieg.revisaoId)}
                      >
                        Abrir revisão
                      </button>
                    )}
                  </div>
                )}

                {!pendenciaSieg && falhasResumo === 0 && jaExistiam === 0 && (resumo.salvos ?? 0) > 0 && (
                  <p className="sieg-ajuda sieg-ajuda--fixo">
                    Tudo gravado. Detalhe no chip <strong>Logs</strong> se quiser auditar.
                  </p>
                )}

                {Array.isArray(resumo.erros) && resumo.erros.length > 0 && (
                  <ul className="sieg-erros ui-scroll-y">
                    {resumo.erros.slice(0, 40).map((e, i) => (
                      <li key={i}>
                        {e.arquivo ? `${e.arquivo}: ` : ''}
                        {textoComDatasBadge(e.erro)}
                      </li>
                    ))}
                    {resumo.erros.length > 40 && <li>… e mais {resumo.erros.length - 40}.</li>}
                  </ul>
                )}
                {Array.isArray(resumo.avisos) && resumo.avisos.length > 0 && (
                  <ul className="sieg-erros sieg-erros--divergencia ui-scroll-y">
                    {resumo.avisos.map((aviso, i) => (
                      <li key={`${aviso.codigo || 'aviso'}-${i}`}>
                        {aviso.codigo || 'Aviso'}
                        {aviso.detalhe?.motivo ? `: ${aviso.detalhe.motivo}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        <div className={`sieg-footer${embedded ? ' fatsieg-unit__footer' : ' fat-modal__footer'}`}>
          {(etapa === 'filtros' || etapa === 'consultando') && (
            <>
              <button type="button" className="ui-btn-primary" onClick={baixarEGravar} disabled={ocupado}>
                Baixar e gravar
              </button>
              {!embedded && (
                <button type="button" className="ui-btn-ghost" onClick={onClose} disabled={ocupado}>
                  Cancelar
                </button>
              )}
              <button
                type="button"
                className="sieg-link"
                onClick={soVerQuantos}
                disabled={ocupado}
              >
                {etapa === 'consultando' ? 'Consultando…' : 'Só ver quantos tem'}
              </button>
            </>
          )}
          {etapa === 'preview' && (
            <>
              <button type="button" className="ui-btn-primary" onClick={baixarEGravar}>
                Baixar e gravar
              </button>
              <button type="button" className="ui-btn-ghost" onClick={() => setEtapa('filtros')}>
                Voltar
              </button>
            </>
          )}
          {etapa === 'importando' && (
            <button
              type="button"
              className="ui-btn-ghost sieg-btn-parar"
              onClick={parar}
              disabled={paradaEmCurso}
              aria-busy={paradaEmCurso}
            >
              {paradaEmCurso ? 'Parando…' : 'Parar'}
            </button>
          )}
          {etapa === 'historico' && (
            <>
              <button type="button" className="ui-btn-ghost" onClick={resetParaFiltros}>
                Voltar ao pedido
              </button>
            </>
          )}
          {etapa === 'fim' && (
            <>
              {lendoHistorico ? (
                <button type="button" className="ui-btn-ghost" onClick={voltarListaHistorico}>
                  Voltar aos logs
                </button>
              ) : null}
              {Array.isArray(resumo?.divergencias) && resumo.divergencias.length > 0 && (
                <button
                  type="button"
                  className="ui-btn-primary"
                  onClick={() => reimportarOQueFaltou(resumo.divergencias)}
                >
                  Reimportar o que faltou
                </button>
              )}
              <button
                type="button"
                className={resumo?.divergencias?.length || lendoHistorico ? 'ui-btn-ghost' : 'ui-btn-primary'}
                onClick={() => {
                  limparSiegUnitSessao(slug, empresaId);
                  if (embedded) {
                    resetParaFiltros();
                    carregarCompetenciasImportadas();
                  } else {
                    onClose();
                  }
                }}
              >
                {embedded ? 'Novo período' : 'Fechar'}
              </button>
            </>
          )}
        </div>
      </>
  );

  if (embedded) {
    return (
      <div className="fatsieg-unit" role="region" aria-label="Importar desta empresa">
        {shell}
      </div>
    );
  }

  return (
    <div
      className="fat-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sieg-modal-title"
      onClick={etapa === 'importando' ? undefined : onClose}
    >
      <div
        className="fat-modal fat-modal--wide fat-modal--shell fat-modal--preview"
        onClick={(e) => e.stopPropagation()}
      >
        {shell}
      </div>
    </div>
  );
}
