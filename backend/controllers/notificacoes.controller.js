/**
 * Controller de notificações — digest Telegram + preview para o app (local).
 */
const telegramConfig = require('../services/telegram-config.service');
const notificacoes = require('../services/notificacoes.service');

function ctxFromReq(req) {
  return {
    centralPool: req.db.central,
    tenantPool: req.db.tenant,
    escritorioId: req.tenant.id,
    slug: req.tenant.slug,
    token: null,
  };
}

async function carregarToken(ctx) {
  const cfg = await telegramConfig.obterTokenEscritorio(ctx.centralPool, ctx.escritorioId);
  ctx.token = cfg?.token || null;
  return cfg;
}

/** GET /notificacoes/digest/preview — gera o texto SEM enviar (app agenda notificação local). */
async function preview(req, res) {
  try {
    if (!req.tenant?.id) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    const ctx = ctxFromReq(req);
    await carregarToken(ctx);
    const { ano, mes } = req.query;
    const { texto, resumo } = await notificacoes.gerarDigest(ctx, { ano, mes });
    const ref = (ano && mes)
      ? { ano: Number(ano), mes: Number(mes) }
      : notificacoes.competenciaReferencia();
    const notificacao = notificacoes.montarNotificacaoApp(resumo, ref);
    res.json({ texto, resumo, notificacao });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/** POST /notificacoes/digest/enviar — envia agora (Telegram). */
async function enviar(req, res) {
  try {
    if (!req.tenant?.id) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    const ctx = ctxFromReq(req);
    await carregarToken(ctx);
    const { modo } = req.body || {};
    const r = (modo === 'por_empresa')
      ? await notificacoes.enviarPorEmpresaEscritorio(ctx)
      : await notificacoes.enviarDigestEscritorio(ctx);
    res.json(r);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = {
  preview,
  enviar,
};
