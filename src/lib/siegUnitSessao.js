/**
 * Sessão unitária SIEG ("Esta empresa"): sobrevive à navegação SPA.
 * - `importando` + jobId: reanexa poll (em andamento).
 * - `concluido`: mantém resumo + log até "Novo período" / nova importação.
 * TTL 24h. Chave por tenant + empresaId.
 */
import { isQuotaExceededError, liberarEspacoLocalStorage } from '@/lib/localStorageEspaco';
import { slugTenantSiegLote } from '@/lib/siegLoteSessao';

export const SIEG_UNIT_SESSAO_VERSION = 1;
export const SIEG_UNIT_TTL_MS = 24 * 60 * 60 * 1000;
const PREFIX = 'ci_sieg_unit_sessao_';
/** Máx. linhas de log no localStorage (o job no backend guarda até 300). */
const MAX_LINHAS_LOG = 200;

export { slugTenantSiegLote as slugTenantSiegUnit };

export function chaveSiegUnitSessao(slug, empresaId) {
  const s = String(slug || slugTenantSiegLote() || 'local').toLowerCase().trim() || 'local';
  const eid = String(empresaId ?? '').trim();
  return `${PREFIX}${s}_${eid}`;
}

function ttlOk(sessao) {
  const savedAt = Number(sessao?.savedAt) || 0;
  return !!savedAt && Date.now() - savedAt <= SIEG_UNIT_TTL_MS;
}

/** Job ainda rodando — Continuar × Descartar / SiegJobWatcher. */
export function sessaoUnitEmAndamento(sessao) {
  if (!sessao || typeof sessao !== 'object') return false;
  if (sessao.version !== SIEG_UNIT_SESSAO_VERSION) return false;
  if (sessao.etapa !== 'importando') return false;
  if (!sessao.jobId) return false;
  if (!ttlOk(sessao)) return false;
  if (!sessao.pedido || typeof sessao.pedido !== 'object') return false;
  if (sessao.empresaId == null || sessao.empresaId === '') return false;
  return true;
}

/** Importação terminada — mostrar tela de resultado até "Novo período". */
export function sessaoUnitConcluida(sessao) {
  if (!sessao || typeof sessao !== 'object') return false;
  if (sessao.version !== SIEG_UNIT_SESSAO_VERSION) return false;
  if (sessao.etapa !== 'concluido') return false;
  if (!ttlOk(sessao)) return false;
  if (!sessao.pedido || typeof sessao.pedido !== 'object') return false;
  if (sessao.empresaId == null || sessao.empresaId === '') return false;
  if (!sessao.resumo || typeof sessao.resumo !== 'object') return false;
  return true;
}

/** Qualquer sessão recuperável ao reabrir o módulo. */
export function sessaoUnitRecuperavel(sessao) {
  return sessaoUnitEmAndamento(sessao) || sessaoUnitConcluida(sessao);
}

/** @deprecated use sessaoUnitEmAndamento — mantido p/ imports antigos */
export function sessaoUnitViva(sessao) {
  return sessaoUnitEmAndamento(sessao);
}

/**
 * Contadores enxutos — sem linhas de log (re-hidrata no poll enquanto roda).
 */
export function enxugarProgressoUnit(p) {
  if (!p || typeof p !== 'object') {
    return {
      baixados: 0,
      salvos: 0,
      falhas: 0,
      etapa: '',
      estado: 'rodando',
      iniciadoEm: 0,
      estimadoSegundos: null,
      estimadoChamadas: null,
    };
  }
  return {
    baixados: p.baixados ?? 0,
    salvos: p.salvos ?? 0,
    falhas: p.falhas ?? 0,
    etapa: p.etapa ? String(p.etapa).slice(0, 200) : '',
    estado: p.estado || 'rodando',
    iniciadoEm: Number(p.iniciadoEm) || 0,
    estimadoSegundos: p.estimadoSegundos ?? null,
    estimadoChamadas: p.estimadoChamadas ?? null,
  };
}

/** Linhas do log — só campos usados pela UI; última fatia. */
export function enxugarLinhasLogUnit(linhas) {
  if (!Array.isArray(linhas) || !linhas.length) return [];
  const fatia = linhas.length > MAX_LINHAS_LOG
    ? linhas.slice(linhas.length - MAX_LINHAS_LOG)
    : linhas;
  return fatia.map((l) => {
    if (!l || typeof l !== 'object') return null;
    return {
      chave: l.chave != null ? String(l.chave).slice(0, 80) : undefined,
      tipo: l.tipo || 'info',
      rotulo: l.rotulo ? String(l.rotulo).slice(0, 80) : undefined,
      resultado: l.resultado != null ? String(l.resultado).slice(0, 240) : undefined,
      texto: l.texto != null ? String(l.texto).slice(0, 280) : undefined,
      nota: l.nota != null ? String(l.nota).slice(0, 120) : undefined,
      estado: l.estado || undefined,
      selo: l.selo != null ? String(l.selo).slice(0, 60) : undefined,
      seloVariant: l.seloVariant || undefined,
      icone: l.icone || undefined,
      periodo: l.periodo && typeof l.periodo === 'object'
        ? { inicio: l.periodo.inicio || '', fim: l.periodo.fim || '' }
        : undefined,
      badges: Array.isArray(l.badges) ? l.badges.slice(0, 8) : undefined,
      chips: Array.isArray(l.chips) ? l.chips.slice(0, 8) : undefined,
      contagens: l.contagens && typeof l.contagens === 'object' ? l.contagens : undefined,
    };
  }).filter(Boolean);
}

export function enxugarResumoUnit(resumo) {
  if (!resumo || typeof resumo !== 'object') {
    return {
      baixados: 0, salvos: 0, duplicadas: 0, falhas: 0,
      eventosIgnorados: 0, duplicadasLayout: 0,
    };
  }
  const dets = Array.isArray(resumo.eventosIgnoradosDetalhe)
    ? resumo.eventosIgnoradosDetalhe.slice(0, 20).map((ev) => ({
        nome: ev?.nome ? String(ev.nome).slice(0, 80) : undefined,
        tpEvento: ev?.tpEvento != null ? String(ev.tpEvento).slice(0, 12) : undefined,
        tipoXml: ev?.tipoXml ? String(ev.tipoXml).slice(0, 20) : undefined,
        sentido: ev?.sentido || undefined,
        chave: ev?.chave ? String(ev.chave).slice(0, 60) : undefined,
        arquivo: ev?.arquivo ? String(ev.arquivo).slice(0, 80) : undefined,
      }))
    : [];
  const divs = Array.isArray(resumo.divergencias)
    ? resumo.divergencias.slice(0, 20).map((d) => ({
        tipo: d?.tipo,
        sentido: d?.sentido,
        janela: d?.janela,
        esperados: d?.esperados,
        baixados: d?.baixados,
      }))
    : [];
  return {
    baixados: resumo.baixados ?? 0,
    salvos: resumo.salvos ?? 0,
    duplicadas: resumo.duplicadas ?? 0,
    falhas: resumo.falhas ?? 0,
    eventos: resumo.eventos ?? 0,
    eventosIgnorados: resumo.eventosIgnorados ?? 0,
    eventosIgnoradosDetalhe: dets,
    duplicadasLayout: resumo.duplicadasLayout ?? 0,
    divergencias: divs,
    porTipo: resumo.porTipo && typeof resumo.porTipo === 'object' ? resumo.porTipo : undefined,
    valores: resumo.valores && typeof resumo.valores === 'object' ? resumo.valores : undefined,
  };
}

/**
 * @returns {null | object}
 */
export function lerSiegUnitSessao(slug, empresaId) {
  if (typeof window === 'undefined' || empresaId == null || empresaId === '') return null;
  const key = chaveSiegUnitSessao(slug, empresaId);
  try {
    let raw = localStorage.getItem(key);
    if (!raw) {
      try { raw = sessionStorage.getItem(key); } catch { /* ignore */ }
    }
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!sessaoUnitRecuperavel(data)) {
      limparSiegUnitSessao(slug, empresaId);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

/** Só sessão em andamento (conflito Continuar × Descartar). */
export function temSiegUnitSessaoViva(slug, empresaId) {
  const s = lerSiegUnitSessao(slug, empresaId);
  return sessaoUnitEmAndamento(s);
}

/**
 * Lista sessões unitárias EM ANDAMENTO do tenant (localStorage + sessionStorage).
 * Usado pelo SiegJobWatcher — concluídas não precisam de poll.
 */
export function listarSiegUnitSessoesVivas(slug) {
  if (typeof window === 'undefined') return [];
  const s = String(slug || slugTenantSiegLote() || 'local').toLowerCase().trim() || 'local';
  const prefix = `${PREFIX}${s}_`;
  const keys = new Set();
  const coletar = (store) => {
    try {
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (k && k.startsWith(prefix)) keys.add(k);
      }
    } catch { /* ignore */ }
  };
  coletar(localStorage);
  try { coletar(sessionStorage); } catch { /* ignore */ }

  const out = [];
  const seenEmp = new Set();
  for (const key of keys) {
    const empresaId = key.slice(prefix.length);
    if (!empresaId || seenEmp.has(empresaId)) continue;
    const data = lerSiegUnitSessao(s, empresaId);
    if (!sessaoUnitEmAndamento(data)) continue;
    seenEmp.add(empresaId);
    out.push(data);
  }
  return out;
}

function montarPedido(payload) {
  return {
    inicio: payload.pedido?.inicio || '',
    fim: payload.pedido?.fim || '',
    tipos: Array.isArray(payload.pedido?.tipos) ? payload.pedido.tipos : [],
    sentidos: Array.isArray(payload.pedido?.sentidos) ? payload.pedido.sentidos : [],
    eventos: !!payload.pedido?.eventos,
    correcao: !!payload.pedido?.correcao,
  };
}

/**
 * Persiste `importando` (job vivo) ou `concluido` (resultado + log).
 * Qualquer outra etapa limpa.
 */
export function salvarSiegUnitSessao(slug, empresaId, payload) {
  if (typeof window === 'undefined' || !payload || empresaId == null || empresaId === '') {
    return { ok: false };
  }
  const etapa = payload.etapa;
  if (etapa !== 'importando' && etapa !== 'concluido') {
    limparSiegUnitSessao(slug, empresaId);
    return { ok: true, limpa: true };
  }
  if (etapa === 'importando' && !payload.jobId) {
    limparSiegUnitSessao(slug, empresaId);
    return { ok: true, limpa: true };
  }
  if (etapa === 'concluido' && (!payload.resumo || typeof payload.resumo !== 'object')) {
    limparSiegUnitSessao(slug, empresaId);
    return { ok: true, limpa: true };
  }

  const key = chaveSiegUnitSessao(slug, empresaId);
  const nome = payload.empresaNome != null
    ? String(payload.empresaNome).trim().slice(0, 120)
    : '';
  const body = {
    version: SIEG_UNIT_SESSAO_VERSION,
    savedAt: Date.now(),
    etapa,
    empresaId: String(empresaId),
    empresaNome: nome,
    jobId: payload.jobId ? String(payload.jobId) : null,
    iniciadoEm: Number(payload.iniciadoEm) || Date.now(),
    pedido: montarPedido(payload),
    progresso: enxugarProgressoUnit(payload.progresso),
  };

  // Log da 1ª importação mantido enquanto roda a correção do que faltou.
  if (Array.isArray(payload.linhasBaseCorrecao) && payload.linhasBaseCorrecao.length) {
    body.linhasBaseCorrecao = enxugarLinhasLogUnit(payload.linhasBaseCorrecao);
  }

  if (etapa === 'concluido') {
    body.jobEstado = payload.jobEstado || payload.progresso?.estado || 'concluido';
    body.resumo = enxugarResumoUnit(payload.resumo);
    const novas = payload.linhas || payload.progresso?.linhas || [];
    const base = Array.isArray(payload.linhasBaseCorrecao) ? payload.linhasBaseCorrecao : [];
    body.linhas = enxugarLinhasLogUnit(base.length ? [...base, ...novas] : novas);
  }

  const json = JSON.stringify(body);
  const writeLocal = () => localStorage.setItem(key, json);
  try {
    writeLocal();
    try { sessionStorage.setItem(key, json); } catch { /* ignore */ }
    return { ok: true };
  } catch (err) {
    if (!isQuotaExceededError(err)) return { ok: false, erro: err };
    // Sem espaço: tenta de novo sem linhas de log (mantém resumo).
    if (etapa === 'concluido' && body.linhas?.length) {
      body.linhas = [];
      const jsonSlim = JSON.stringify(body);
      try {
        localStorage.setItem(key, jsonSlim);
        try { sessionStorage.setItem(key, jsonSlim); } catch { /* ignore */ }
        return { ok: true, semLog: true };
      } catch { /* cai no fluxo padrão */ }
    }
    liberarEspacoLocalStorage({ forceAll: false });
    try {
      writeLocal();
      try { sessionStorage.setItem(key, json); } catch { /* ignore */ }
      return { ok: true, liberou: true };
    } catch {
      try {
        sessionStorage.setItem(key, json);
        return { ok: true, sessionOnly: true };
      } catch (err2) {
        return { ok: false, erro: err2 };
      }
    }
  }
}

export function limparSiegUnitSessao(slug, empresaId) {
  if (typeof window === 'undefined' || empresaId == null || empresaId === '') return;
  const key = chaveSiegUnitSessao(slug, empresaId);
  try { localStorage.removeItem(key); } catch { /* ignore */ }
  try { sessionStorage.removeItem(key); } catch { /* ignore */ }
}
