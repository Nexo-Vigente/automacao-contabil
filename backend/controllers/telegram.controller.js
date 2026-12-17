/**
 * Controller: configuração Telegram (robô de obrigações).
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

async function obter(req, res) {
  const userId = req.user?.id;
  const escritorioId = req.tenant?.id;
  if (!userId || !escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  try {
    const config = await telegramConfig.obterConfig(req.db.central, escritorioId, userId);
    return res.json(config);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao carregar configuração.' });
  }
}

async function salvar(req, res) {
  const userId = req.user?.id;
  const escritorioId = req.tenant?.id;
  if (!userId || !escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  try {
    const config = await telegramConfig.salvarConfig(
      req.db.central,
      escritorioId,
      userId,
      req.body || {}
    );
    return res.json(config);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao salvar configuração.' });
  }
}

async function testar(req, res) {
  const userId = req.user?.id;
  const escritorioId = req.tenant?.id;
  if (!userId || !escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  try {
    const r = await notificacoes.enviarTeste(req.db.central, escritorioId, userId);
    if (!r.ok) {
      return res.status(400).json({ error: r.motivo || 'Falha ao enviar teste.' });
    }
    return res.json({ ok: true, enviadas: r.enviadas || 1 });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao enviar teste.' });
  }
}

async function previewDigest(req, res) {
  const escritorioId = req.tenant?.id;
  if (!escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  try {
    const ctx = ctxFromReq(req);
    const cfg = await telegramConfig.obterTokenEscritorio(req.db.central, escritorioId);
    ctx.token = cfg?.token || null;
    const { texto, resumo } = await notificacoes.gerarDigest(ctx, {
      ano: req.query.ano,
      mes: req.query.mes,
    });
    return res.json({ texto, resumo });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao gerar digest.' });
  }
}

module.exports = { obter, salvar, testar, previewDigest };
