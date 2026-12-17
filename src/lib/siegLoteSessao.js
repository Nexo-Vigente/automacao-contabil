/**
 * Sessão do lote SIEG (sobrevive à navegação SPA).
 * Payload enxuto: preserva linhas de log sanitizadas. TTL 24h. Chave por tenant.
 * Arquivo: histórico de lotes parados (só consulta — sem retomar).
 */
import { isQuotaExceededError, liberarEspacoLocalStorage } from '@/lib/localStorageEspaco';

export const SIEG_LOTE_SESSAO_VERSION = 1;
export const SIEG_LOTE_TTL_MS = 24 * 60 * 60 * 1000;
export const SIEG_LOTE_ARQUIVO_MAX = 8;
const PREFIX = 'ci_sieg_lote_sessao_';
const PREFIX_ARQUIVO = 'ci_sieg_lote_arquivo_';
const SIEG_LOG_LINHAS_MAX = 120;

/** Só rodando / Parando… — Parar encerra e arquiva (não existe mais “pausado” vivo). */
const ESTADOS_VIVOS = new Set(['rodando', 'pausando']);

/**
 * Job id = `sieg-{empresaId}-{ts}-{rand}`. Dono canônico do job (não confiar só no idx da fila).
 * @returns {string|null}
 */
export function empresaIdDoJobSieg(jobId) {
  const m = String(jobId || '').match(/^sieg-(\d+)-/);
  return m ? m[1] : null;
}

function statusTerminalArquivo(st) {
  return st === 'ok' || st === 'erro' || st === 'pausada' || st === 'interrompida';
}

function textoCurto(valor, max = 320) {
  if (valor == null) return undefined;
  return String(valor).slice(0, max);
}

/**
 * Guarda somente os campos que a tela realmente renderiza. Assim o F5 não
 * apaga o acompanhamento e também não persiste XML, respostas cruas ou erros
 * extensos da integração.
 */
function enxugarLinhasLog(linhas) {
  if (!Array.isArray(linhas)) return [];
  return linhas.slice(-SIEG_LOG_LINHAS_MAX).map((linha) => {
    const out = {
      t: Number(linha?.t) || undefined,
      chave: textoCurto(linha?.chave, 180),
      texto: textoCurto(linha?.texto),
      tipo: textoCurto(linha?.tipo, 24),
      estado: textoCurto(linha?.estado, 24),
      rotulo: textoCurto(linha?.rotulo, 160),
      resultado: textoCurto(linha?.resultado),
      nota: textoCurto(linha?.nota),
      pagina: Number.isFinite(Number(linha?.pagina)) ? Number(linha.pagina) : undefined,
      selo: textoCurto(linha?.selo, 120),
      seloVariant: textoCurto(linha?.seloVariant, 24),
      icone: textoCurto(linha?.icone, 24),
    };
    if (linha?.periodo?.inicio || linha?.periodo?.fim) {
      out.periodo = {
        inicio: textoCurto(linha.periodo.inicio, 10),
        fim: textoCurto(linha.periodo.fim, 10),
      };
    }
    if (Array.isArray(linha?.badges)) {
      out.badges = linha.badges.slice(0, 4).map((b) => ({
        k: textoCurto(b?.k, 24),
        label: textoCurto(b?.label, 80),
      }));
    }
    if (linha?.contagens && typeof linha.contagens === 'object') {
      out.contagens = {
        notas: Number(linha.contagens.notas) || 0,
        salvos: Number(linha.contagens.salvos) || 0,
        duplicadas: Number(linha.contagens.duplicadas) || 0,
        falhas: Number(linha.contagens.falhas) || 0,
        ignorados: Number(linha.contagens.ignorados) || 0,
      };
    }
    return Object.fromEntries(Object.entries(out).filter(([, value]) => value !== undefined));
  });
}

function enxugarEventosIgnorados(detalhes) {
  if (!Array.isArray(detalhes)) return [];
  return detalhes.slice(0, 50).map((ev) => ({
    arquivo: textoCurto(ev?.arquivo, 180),
    tpEvento: textoCurto(ev?.tpEvento, 24),
    nome: textoCurto(ev?.nome, 120),
    chave: textoCurto(ev?.chave, 64),
    tipoXml: textoCurto(ev?.tipoXml, 40),
    sentido: textoCurto(ev?.sentido, 16),
  }));
}

/** Slug do tenant: hostname (subdomínio) ou fallback. */
export function slugTenantSiegLote() {
  if (typeof window === 'undefined') return 'local';
  try {
    const host = String(window.location.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1') return 'local';
    const parts = host.split('.');
    if (parts.length >= 3) return parts[0] || 'local';
    return host.replace(/[^a-z0-9_-]/g, '_') || 'local';
  } catch {
    return 'local';
  }
}

export function chaveSiegLoteSessao(slug) {
  const s = String(slug || slugTenantSiegLote() || 'local').toLowerCase().trim() || 'local';
  return `${PREFIX}${s}`;
}

export function enxugarResultadoEmpresa(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    status: r.status || 'aguardando',
    baixadas: r.baixadas ?? null,
    entraram: r.entraram ?? null,
    jaExistiam: r.jaExistiam ?? null,
    erros: r.erros ?? null,
    tempoMs: r.tempoMs ?? null,
    erroMsg: r.erroMsg ? String(r.erroMsg).slice(0, 240) : '',
    jobId: r.jobId || null,
    jobEstado: r.jobEstado ?? null,
    linhas: enxugarLinhasLog(r.linhas),
    // resumo mínimo p/ linha "100% concluído" — sem erros[] longos
    resumo: r.resumo && typeof r.resumo === 'object'
      ? {
          baixados: r.baixadas ?? r.resumo.baixados ?? 0,
          salvos: r.entraram ?? r.resumo.salvos ?? 0,
          duplicadas: r.jaExistiam ?? r.resumo.duplicadas ?? 0,
          falhas: r.erros ?? r.resumo.falhas ?? 0,
          eventosIgnorados: r.resumo.eventosIgnorados ?? 0,
          eventosIgnoradosDetalhe: enxugarEventosIgnorados(r.resumo.eventosIgnoradosDetalhe),
          representacoesConsolidadas: Number(r.resumo.representacoesConsolidadas) || 0,
          consolidacaoV2: r.resumo.consolidacaoV2 && typeof r.resumo.consolidacaoV2 === 'object'
            ? {
                documentos: Number(r.resumo.consolidacaoV2.documentos) || 0,
                identidades: Number(r.resumo.consolidacaoV2.identidades) || 0,
                equivalentes: Number(r.resumo.consolidacaoV2.equivalentes) || 0,
                complementares: Number(r.resumo.consolidacaoV2.complementares) || 0,
                repeticoesBinarias: Number(r.resumo.consolidacaoV2.repeticoesBinarias) || 0,
              }
            : null,
          valores: r.resumo.valores && typeof r.resumo.valores === 'object'
            ? r.resumo.valores
            : null,
        }
      : null,
  };
}

export function enxugarResultadosMap(resultados) {
  const out = {};
  if (!resultados || typeof resultados !== 'object') return out;
  for (const [id, r] of Object.entries(resultados)) {
    const slim = enxugarResultadoEmpresa(r);
    if (slim) out[id] = slim;
  }
  return out;
}

/** Mapa id→nome (máx. 120 chars) para toast fora do painel. */
export function enxugarNomesPorId(nomes) {
  const out = {};
  if (!nomes || typeof nomes !== 'object') return out;
  for (const [id, nome] of Object.entries(nomes)) {
    const n = String(nome || '').trim().slice(0, 120);
    if (n) out[String(id)] = n;
  }
  return out;
}

export function sessaoLoteViva(sessao) {
  if (!sessao || typeof sessao !== 'object') return false;
  if (sessao.version !== SIEG_LOTE_SESSAO_VERSION) return false;
  if (!ESTADOS_VIVOS.has(sessao.loteEstado)) return false;
  const savedAt = Number(sessao.savedAt) || 0;
  if (!savedAt || Date.now() - savedAt > SIEG_LOTE_TTL_MS) return false;
  if (!Array.isArray(sessao.filaIds) || !sessao.filaIds.length) return false;
  if (!sessao.pedido || typeof sessao.pedido !== 'object') return false;
  return true;
}

/**
 * @returns {null | object}
 */
export function lerSiegLoteSessao(slug) {
  if (typeof window === 'undefined') return null;
  const key = chaveSiegLoteSessao(slug);
  try {
    let raw = localStorage.getItem(key);
    if (!raw) {
      try { raw = sessionStorage.getItem(key); } catch { /* ignore */ }
    }
    if (!raw) return null;
    const data = JSON.parse(raw);
    // O estado legado “pausado” deixou de ser vivo — vira histórico e some da chave viva.
    if (data?.loteEstado === 'pausado') {
      arquivarSiegLoteSessao(slug, data);
      limparSiegLoteSessao(slug);
      return null;
    }
    if (!sessaoLoteViva(data)) {
      limparSiegLoteSessao(slug);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function temSiegLoteSessaoViva(slug) {
  return !!lerSiegLoteSessao(slug);
}

/**
 * Persiste só estados vivos. Payload pequeno, com log visual sanitizado.
 * Em cota cheia: tenta liberar caches e, se falhar, sessionStorage.
 */
export function salvarSiegLoteSessao(slug, payload) {
  if (typeof window === 'undefined' || !payload) return { ok: false };
  if (!ESTADOS_VIVOS.has(payload.loteEstado)) {
    limparSiegLoteSessao(slug);
    return { ok: true, limpa: true };
  }
  const key = chaveSiegLoteSessao(slug);
  const body = {
    version: SIEG_LOTE_SESSAO_VERSION,
    savedAt: Date.now(),
    loteEstado: payload.loteEstado,
    startedAt: Number(payload.startedAt) || 0,
    idx: Math.max(0, Number(payload.idx) || 0),
    filaIds: Array.isArray(payload.filaIds) ? payload.filaIds.map(String) : [],
    pedido: {
      inicio: payload.pedido?.inicio || '',
      fim: payload.pedido?.fim || '',
      tipos: Array.isArray(payload.pedido?.tipos) ? payload.pedido.tipos : [],
      sentidos: Array.isArray(payload.pedido?.sentidos) ? payload.pedido.sentidos : [],
      eventos: !!payload.pedido?.eventos,
    },
    resultados: enxugarResultadosMap(payload.resultados),
    jobId: payload.jobId || null,
    empresaId: payload.empresaId != null ? String(payload.empresaId) : null,
    paused: !!payload.paused,
    // nomes para o toast fora do painel — mapa id → string curta
    nomesPorId: enxugarNomesPorId(payload.nomesPorId),
  };
  const json = JSON.stringify(body);
  const writeLocal = () => localStorage.setItem(key, json);
  try {
    writeLocal();
    try { sessionStorage.setItem(key, json); } catch { /* ignore */ }
    return { ok: true };
  } catch (err) {
    if (!isQuotaExceededError(err)) return { ok: false, erro: err };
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

export function limparSiegLoteSessao(slug) {
  if (typeof window === 'undefined') return;
  const key = chaveSiegLoteSessao(slug);
  try { localStorage.removeItem(key); } catch { /* ignore */ }
  try { sessionStorage.removeItem(key); } catch { /* ignore */ }
}

export function chaveSiegLoteArquivo(slug) {
  const s = String(slug || slugTenantSiegLote() || 'local').toLowerCase().trim() || 'local';
  return `${PREFIX_ARQUIVO}${s}`;
}

/** Rótulo curto p/ dropdown (período · progresso · onde parou). */
export function rotuloSiegLoteSessao(sessao) {
  if (!sessao || typeof sessao !== 'object') return 'Sessão parada';
  const ini = String(sessao.pedido?.inicio || '').trim();
  const fim = String(sessao.pedido?.fim || '').trim();
  const periodo = ini && fim ? `${ini} → ${fim}` : (ini || fim || 'sem período');
  const fila = Array.isArray(sessao.filaIds) ? sessao.filaIds : [];
  const total = fila.length;
  let feitos = 0;
  const res = sessao.resultados && typeof sessao.resultados === 'object' ? sessao.resultados : {};
  for (const id of fila) {
    const r = res[id] || res[String(id)];
    if (statusTerminalArquivo(r?.status)) feitos += 1;
  }
  const prog = total > 0 ? `${feitos}/${total}` : '0/0';
  const nomes = sessao.nomesPorId && typeof sessao.nomesPorId === 'object' ? sessao.nomesPorId : {};
  if (total > 0 && feitos >= total) {
    const idUlt = fila[fila.length - 1];
    const nomeUlt = idUlt
      ? String(nomes[String(idUlt)] || nomes[idUlt] || '').trim()
      : '';
    const ult = nomeUlt ? ` · última: ${nomeUlt.slice(0, 40)}` : ' · concluído';
    return `${periodo} · ${prog}${ult}`;
  }
  const idx = Math.max(0, Number(sessao.idx) || 0);
  const idParou = fila[idx] || sessao.empresaId || null;
  const nomeParou = idParou
    ? String(nomes[String(idParou)] || nomes[idParou] || '').trim()
    : '';
  const onde = nomeParou ? ` · parou: ${nomeParou.slice(0, 40)}` : '';
  return `${periodo} · ${prog}${onde}`;
}

function normalizarSessaoParaArquivo(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const filaIds = Array.isArray(payload.filaIds) ? payload.filaIds.map(String) : [];
  if (!filaIds.length) return null;
  if (!payload.pedido || typeof payload.pedido !== 'object') return null;
  return {
    version: SIEG_LOTE_SESSAO_VERSION,
    savedAt: Date.now(),
    loteEstado: 'parada',
    startedAt: Number(payload.startedAt) || 0,
    idx: Math.max(0, Number(payload.idx) || 0),
    filaIds,
    pedido: {
      inicio: payload.pedido?.inicio || '',
      fim: payload.pedido?.fim || '',
      tipos: Array.isArray(payload.pedido?.tipos) ? payload.pedido.tipos : [],
      sentidos: Array.isArray(payload.pedido?.sentidos) ? payload.pedido.sentidos : [],
      eventos: !!payload.pedido?.eventos,
    },
    resultados: enxugarResultadosMap(payload.resultados),
    jobId: null,
    empresaId: payload.empresaId != null ? String(payload.empresaId) : null,
    paused: true,
    nomesPorId: enxugarNomesPorId(payload.nomesPorId),
  };
}

function lerArquivoBruto(slug) {
  if (typeof window === 'undefined') return { version: 1, items: [] };
  const key = chaveSiegLoteArquivo(slug);
  try {
    let raw = localStorage.getItem(key);
    if (!raw) {
      try { raw = sessionStorage.getItem(key); } catch { /* ignore */ }
    }
    if (!raw) return { version: 1, items: [] };
    const data = JSON.parse(raw);
    const items = Array.isArray(data?.items) ? data.items : [];
    return { version: 1, items };
  } catch {
    return { version: 1, items: [] };
  }
}

function gravarArquivoBruto(slug, body) {
  if (typeof window === 'undefined') return { ok: false };
  const key = chaveSiegLoteArquivo(slug);
  const json = JSON.stringify(body);
  const writeLocal = () => localStorage.setItem(key, json);
  try {
    writeLocal();
    try { sessionStorage.setItem(key, json); } catch { /* ignore */ }
    return { ok: true };
  } catch (err) {
    if (!isQuotaExceededError(err)) return { ok: false, erro: err };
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

function podarArquivoItems(items) {
  const agora = Date.now();
  const vivos = (Array.isArray(items) ? items : []).filter((it) => {
    if (!it || typeof it !== 'object' || !it.id || !it.sessao) return false;
    const t = Number(it.archivedAt) || Number(it.sessao?.savedAt) || 0;
    if (!t || agora - t > SIEG_LOTE_TTL_MS) return false;
    return Array.isArray(it.sessao.filaIds) && it.sessao.filaIds.length > 0;
  });
  vivos.sort((a, b) => (Number(b.archivedAt) || 0) - (Number(a.archivedAt) || 0));
  return vivos.slice(0, SIEG_LOTE_ARQUIVO_MAX);
}

/**
 * Lista histórico de lotes parados (mais recente primeiro) — só consulta.
 * @returns {{ id: string, archivedAt: number, label: string, sessao: object }[]}
 */
export function listarSiegLoteArquivo(slug) {
  const { items } = lerArquivoBruto(slug);
  const podados = podarArquivoItems(items);
  if (podados.length !== items.length) {
    gravarArquivoBruto(slug, { version: 1, items: podados });
  }
  return podados.map((it) => ({
    id: String(it.id),
    archivedAt: Number(it.archivedAt) || 0,
    label: it.label || rotuloSiegLoteSessao(it.sessao),
    sessao: it.sessao,
  }));
}

/**
 * Guarda o lote parado no arquivo do tenant (histórico; sem retomar).
 * @returns {{ ok: boolean, id?: string }}
 */
export function arquivarSiegLoteSessao(slug, payload) {
  const sessao = normalizarSessaoParaArquivo(payload);
  if (!sessao) return { ok: false };
  const id = `s${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const item = {
    id,
    archivedAt: Date.now(),
    label: rotuloSiegLoteSessao(sessao),
    sessao,
  };
  const atual = podarArquivoItems(lerArquivoBruto(slug).items);
  const next = podarArquivoItems([item, ...atual]);
  const w = gravarArquivoBruto(slug, { version: 1, items: next });
  if (!w.ok) return { ok: false, erro: w.erro };
  return { ok: true, id };
}

export function removerSiegLoteArquivoItem(slug, id) {
  const key = String(id || '');
  if (!key) return { ok: false };
  const atual = podarArquivoItems(lerArquivoBruto(slug).items);
  const next = atual.filter((it) => String(it.id) !== key);
  return gravarArquivoBruto(slug, { version: 1, items: next });
}

/**
 * Lê sessão do arquivo sem remover (consulta do histórico).
 * @returns {null | object} sessão
 */
export function lerSiegLoteArquivoItem(slug, id) {
  const key = String(id || '');
  if (!key) return null;
  const atual = podarArquivoItems(lerArquivoBruto(slug).items);
  const found = atual.find((it) => String(it.id) === key);
  return found?.sessao || null;
}
