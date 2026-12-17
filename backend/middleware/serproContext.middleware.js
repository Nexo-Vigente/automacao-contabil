/**
 * Carrega config Serpro do escritório (banco tenant) — sem fallback .env em multi-tenant.
 * Também anexa headers X-Serpro-* no res.json quando houve chamada paga na requisição (toast).
 */
const escritorioService = require('../modulos/cps/escritorio-responsavel.service');
const { serproSomenteCache } = require('../nucleo/serpro/resolver-serpro-config');
const { runWithSerproContext, getStore } = require('../utils/serproRequestContext');
const { CUSTO_REF } = require('../modulos/serpro/serpro-usage.service');

const SERPRO_EXPOSE =
  'Content-Disposition, X-Filename, X-Serpro-Custo, X-Serpro-Chamadas, X-Serpro-Resumo';

function anexarHeadersGastoSerpro(res) {
  const store = getStore();
  const gasto = store?.gastoReq;
  if (!gasto || !gasto.chamadas) return;
  const custo = Math.round(Number(gasto.custo || 0) * 10000) / 10000;
  // Só avisa o front quando houve custo estimado > 0 (produção). Trial/mock = silêncio.
  if (!(custo > 0)) return;
  try {
    const prev = String(res.getHeader('Access-Control-Expose-Headers') || '');
    const merged = prev
      ? `${prev}, X-Serpro-Custo, X-Serpro-Chamadas, X-Serpro-Resumo`
      : SERPRO_EXPOSE;
    res.setHeader('Access-Control-Expose-Headers', merged);
    res.setHeader('X-Serpro-Custo', String(custo));
    res.setHeader('X-Serpro-Chamadas', String(gasto.chamadas));
    const detalhe = Object.entries(gasto.porMetodo || {})
      .filter(([, qtd]) => Number(qtd) > 0)
      .map(([metodo, qtd]) => {
        const unitario = CUSTO_REF[metodo] != null ? CUSTO_REF[metodo] : 0;
        const n = Number(qtd) || 0;
        return {
          metodo,
          qtd: n,
          unitario,
          subtotal: Math.round(unitario * n * 10000) / 10000,
        };
      });
    const resumo = {
      custo,
      chamadas: gasto.chamadas,
      porMetodo: gasto.porMetodo || {},
      detalhe,
      origem: store.origem || null,
    };
    res.setHeader('X-Serpro-Resumo', Buffer.from(JSON.stringify(resumo), 'utf8').toString('base64url'));
  } catch {
    /* não quebra a resposta */
  }
}

function wrapResJsonComGastoSerpro(res) {
  if (res.__serproGastoWrapped) return;
  res.__serproGastoWrapped = true;
  const originalJson = res.json.bind(res);
  res.json = function serproJson(body) {
    anexarHeadersGastoSerpro(res);
    return originalJson(body);
  };
  const originalSend = res.send.bind(res);
  res.send = function serproSend(body) {
    anexarHeadersGastoSerpro(res);
    return originalSend(body);
  };
}

async function loadSerproContextMiddleware(req, res, next) {
  if (!req.user?.id) return next();

  try {
    const ctx = escritorioService.ctxFromTenant(req.tenant);
    const config = await escritorioService.resolveSerproConfig(req.user.id, ctx);
    const forcarRefresh = req.query?.sync === 'true' || req.query?.force === 'true';
    const preferirCache = req.query?.cache === 'true';
    const cacheOnly = serproSomenteCache(req.tenant) || config?.cacheOnly;

    let permitirSerpro = req.method !== 'GET' || forcarRefresh || preferirCache;
    if (!config?.ready || config?.mock || cacheOnly) {
      permitirSerpro = false;
    }
    if (process.env.SERPRO_CACHE_ONLY === 'true') {
      permitirSerpro = forcarRefresh && config?.ready && !config?.mock && !cacheOnly;
    }

    const origem = `${req.method} ${req.baseUrl || ''}${req.path || req.url || ''}`.slice(0, 120);
    return runWithSerproContext(
      {
        userId: req.user.id,
        tenantId: req.tenant?.id || null,
        config,
        permitirSerpro,
        forcarRefresh,
        cacheOnly,
        origem,
        gastoReq: { custo: 0, chamadas: 0, porMetodo: {} },
      },
      () => {
        wrapResJsonComGastoSerpro(res);
        return next();
      }
    );
  } catch (err) {
    return next(err);
  }
}

module.exports = { loadSerproContextMiddleware };
