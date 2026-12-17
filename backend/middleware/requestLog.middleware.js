/**
 * Log estruturado por request — substitui o antigo logger.acesso() (uma linha
 * ANTES da resposta, sem status) por uma linha DEPOIS da resposta:
 *
 *   17:42:05  GET   /api/empresas/24                    200   22ms  → objeto (12 chaves)
 *   17:42:06  GET   /api/fiscal/caixa-postal/24/resumo  ❌502  130ms  Integração Serpro não configurada  [req#a4f2]
 *
 * Anti-spam: rotas de polling repetidas (mesmo user+método+rota+status) dentro
 * da janela viram UMA linha "×N" ao fim da janela.
 *
 * Desligar: LOG_ACESSO=0 no .env.
 */
const JANELA_SPAM_MS = 60 * 1000;

// chave → { count, exemplo, timer }
const repetidos = new Map();

const CORES = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  verde: '\x1b[32m',
  vermelho: '\x1b[31m',
  amarelo: '\x1b[33m',
  ciano: '\x1b[36m',
};

function corStatus(status) {
  if (status >= 500) return CORES.vermelho;
  if (status >= 400) return CORES.amarelo;
  return CORES.verde;
}

function hora(d = new Date()) {
  return d.toLocaleTimeString('pt-BR', { hour12: false, timeZone: 'America/Sao_Paulo' });
}

function reqIdCurto() {
  return Math.random().toString(36).slice(2, 6);
}

/** Resumo humano do corpo da resposta (para a linha de log). */
function resumirBody(body, status) {
  try {
    if (body == null) return '';
    if (Array.isArray(body)) return `${body.length} itens`;
    if (typeof body === 'string') return body.slice(0, 80);
    if (typeof body === 'object') {
      if (body.error) return String(body.error).slice(0, 120);
      if (body.erro) return String(body.erro).slice(0, 120);
      if (body.message && status >= 400) return String(body.message).slice(0, 120);
      const chaves = Object.keys(body);
      // Heurísticas úteis: listas embrulhadas { empresas: [...] }, { total: N }
      for (const k of chaves) {
        if (Array.isArray(body[k])) return `${k}: ${body[k].length} itens`;
      }
      if (typeof body.total === 'number') return `total: ${body.total}`;
      return `objeto (${chaves.length} chaves)`;
    }
    return '';
  } catch {
    return '';
  }
}

function imprimirLinha({ metodo, rota, status, ms, resumo, reqId, repet }) {
  if (process.env.LOG_ACESSO === '0') return;
  const cor = corStatus(status);
  const icone = status >= 400 ? '❌' : '';
  const partes = [
    `${CORES.dim}${hora()}${CORES.reset}`,
    metodo.padEnd(6),
    rota,
    `${cor}${icone}${status}${CORES.reset}`,
    `${ms}ms`.padStart(6),
  ];
  if (repet > 1) partes.push(`${CORES.ciano}×${repet} no último minuto${CORES.reset}`);
  else if (resumo) partes.push(`${CORES.dim}→ ${resumo}${CORES.reset}`);
  if (status >= 400 && reqId) partes.push(`${CORES.dim}[req#${reqId}]${CORES.reset}`);
  console.log(partes.join('  '));
}

/** Agrupa repetições: 1ª imprime na hora; seguintes acumulam e saem como "×N". */
function logComAntiSpam(linha) {
  const chave = `${linha.uid}|${linha.metodo}|${linha.rota}|${linha.status}`;
  const atual = repetidos.get(chave);
  if (!atual) {
    imprimirLinha({ ...linha, repet: 1 });
    const timer = setTimeout(() => {
      const r = repetidos.get(chave);
      repetidos.delete(chave);
      if (r && r.count > 1) imprimirLinha({ ...r.exemplo, repet: r.count });
    }, JANELA_SPAM_MS);
    if (timer.unref) timer.unref();
    repetidos.set(chave, { count: 1, exemplo: linha, timer });
    return;
  }
  atual.count += 1;
  atual.exemplo = linha; // guarda a mais recente (ms/resumo atualizados)
}

function requestLogMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') return next();

  const inicio = Date.now();
  req.reqId = reqIdCurto();

  // Captura resumo da resposta sem alterar comportamento
  const jsonOriginal = res.json.bind(res);
  res.json = (body) => {
    req._logBody = body;
    return jsonOriginal(body);
  };

  res.on('finish', () => {
    try {
      const ms = Date.now() - inicio;
      const status = res.statusCode;
      const rota = req.originalUrl || req.path;
      const uid = req.userId ?? req.user?.id ?? '—';
      const resumo = resumirBody(req._logBody, status);

      logComAntiSpam({ metodo: req.method, rota, status, ms, resumo, uid, reqId: req.reqId });
    } catch {
      /* log nunca derruba request */
    }
  });

  next();
}

module.exports = { requestLogMiddleware };
