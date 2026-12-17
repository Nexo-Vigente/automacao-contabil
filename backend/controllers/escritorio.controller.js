/**
 * API — escritório responsável (contratante Serpro / white-label).
 */
const escritorioService = require('../modulos/cps/escritorio-responsavel.service');
const iaConfigService = require('../modulos/cps/escritorio-ia-config.service');
const logger = require('../utils/logger');

function ctx(req) {
  return escritorioService.ctxFromTenant(req.tenant);
}

async function status(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const c = ctx(req);
    const teste = req.query.testar === '1'
      ? await escritorioService.testarConexao(userId, c)
      : null;
    const statusData = await escritorioService.getStatus(userId, c);
    return res.json({ ...statusData, teste });
  } catch (err) {
    logger.error('ESCRITORIO_STATUS', err.message, req);
    return res.status(500).json({ error: 'Erro ao carregar escritório responsável.' });
  }
}

async function formulario(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const data = await escritorioService.getFormulario(userId, ctx(req));
    return res.json(data);
  } catch (err) {
    logger.error('ESCRITORIO_FORM', err.message, req);
    return res.status(500).json({ error: 'Erro ao carregar formulário.' });
  }
}

async function salvar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const c = ctx(req);
    // Só grava — NÃO testa conexão (teste só em POST /testar)
    const statusData = await escritorioService.salvar(userId, req.body || {}, c);
    return res.json(statusData);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) logger.error('ESCRITORIO_SALVAR', err.message, req);
    return res.status(status).json({ error: err.message || 'Erro ao salvar escritório.' });
  }
}

async function testar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const c = ctx(req);
    const teste = await escritorioService.testarConexao(userId, c);
    const statusData = await escritorioService.getStatus(userId, c);
    return res.json({ ...statusData, teste });
  } catch (err) {
    logger.error('ESCRITORIO_TESTAR', err.message, req);
    return res.status(500).json({ error: err.message || 'Erro ao testar conexão.' });
  }
}

async function remover(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const statusData = await escritorioService.remover(userId, ctx(req));
    return res.json(statusData);
  } catch (err) {
    logger.error('ESCRITORIO_REMOVER', err.message, req);
    return res.status(500).json({ error: 'Erro ao remover cadastro.' });
  }
}

/** Agregador O10 — painel config escritório (contratante + telegram + tenant). */
async function config(req, res) {
  const userId = req.user?.id;
  const escritorioId = req.tenant?.id;
  if (!userId || !escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }

  try {
    const telegramConfig = require('../services/telegram-config.service');
    const { normalizarModulos } = require('../nucleo/entitlements/modulos');
    const c = ctx(req);
    const t = req.tenant;

    const [contratante, telegram, consultor] = await Promise.all([
      escritorioService.getStatus(userId, c),
      telegramConfig.obterConfig(req.db.central, escritorioId, userId),
      iaConfigService.obterConfig(req.db.central, escritorioId, t.slug),
    ]);

    return res.json({
      contratante,
      telegram,
      consultor,
      tenant: {
        slug: t.slug,
        nome: t.nome,
        modulos: normalizarModulos(t),
        pacote: t.pacote || 'cerebro',
        consultorModelo: consultor.consultorModelo,
        consultorLimiteUsd: consultor.consultorLimiteUsd,
        serproAtivo: t.serpro_ativo,
        serproTrial: t.serpro_trial,
        serproAmbiente: t.serpro_ambiente || 'mock',
      },
    });
  } catch (err) {
    logger.error('ESCRITORIO_CONFIG', err.message, req);
    return res.status(500).json({ error: 'Erro ao carregar configuração do escritório.' });
  }
}

async function salvarAmbiente(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const c = ctx(req);
    await escritorioService.salvarAmbiente(c, req.body?.ambiente);
    const teste = req.body?.testar
      ? await escritorioService.testarConexao(userId, c)
      : null;
    const statusData = await escritorioService.getStatus(userId, c);
    return res.json({ ...statusData, teste });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) logger.error('ESCRITORIO_AMBIENTE', err.message, req);
    return res.status(status).json({ error: err.message || 'Erro ao salvar ambiente.' });
  }
}

async function salvarConsultor(req, res) {
  const userId = req.user?.id;
  const escritorioId = req.tenant?.id;
  const slug = req.tenant?.slug;
  if (!userId || !escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }

  try {
    const data = await iaConfigService.salvarConfig(
      req.db.central,
      escritorioId,
      slug,
      req.body || {}
    );
    return res.json(data);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) logger.error('ESCRITORIO_CONSULTOR_SALVAR', err.message, req);
    return res.status(status).json({ error: err.message || 'Erro ao salvar configuração IA.' });
  }
}

async function testarConsultorChave(req, res) {
  const userId = req.user?.id;
  const escritorioId = req.tenant?.id;
  const slug = req.tenant?.slug;
  if (!userId || !escritorioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }

  try {
    const data = await iaConfigService.testarChave(
      req.db.central,
      escritorioId,
      slug,
      req.body || {}
    );
    return res.json(data);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) logger.error('ESCRITORIO_CONSULTOR_TESTAR', err.message, req);
    return res.status(status).json({ error: err.message || 'Falha ao testar chave.' });
  }
}

/** GET /api/escritorio/marca — formulário da marca dos PDFs. */
async function getMarca(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const marcaSvc = require('../modulos/cps/marca-escritorio.service');
    const data = await marcaSvc.getMarcaFormulario(req.tenant?.slug);
    return res.json(data);
  } catch (err) {
    logger.error('ESCRITORIO_MARCA_GET', err.message, req);
    return res.status(500).json({ error: 'Erro ao carregar marca do escritório.' });
  }
}

/** PUT /api/escritorio/marca — salva marca visual + identidade (sem exigir PFX). */
async function salvarMarca(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const marcaSvc = require('../modulos/cps/marca-escritorio.service');
    await marcaSvc.salvarMarca(req.body || {}, {
      slug: req.tenant?.slug,
      escritorioCentralId: req.tenant?.id || null,
      userId,
    });
    const data = await marcaSvc.getMarcaFormulario(req.tenant?.slug);
    return res.json(data);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) logger.error('ESCRITORIO_MARCA_SALVAR', err.message, req);
    return res.status(status).json({ error: err.message || 'Erro ao salvar marca.' });
  }
}

/** GET /api/escritorio/marca/logo — PNG/JPEG do logo cadastrado (tema Personalizado). */
async function getMarcaLogo(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const fs = require('fs');
    const path = require('path');
    const marcaSvc = require('../modulos/cps/marca-escritorio.service');
    const m = await marcaSvc.loadMarcaEscritorio(req.tenant?.slug);
    if (!m?.logo_path || !fs.existsSync(m.logo_path)) {
      return res.status(404).json({ error: 'Logo não cadastrado.' });
    }
    const ext = path.extname(m.logo_path).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
        ? 'image/webp'
        : 'image/png';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(fs.readFileSync(m.logo_path));
  } catch (err) {
    logger.error('ESCRITORIO_MARCA_LOGO', err.message, req);
    return res.status(500).json({ error: 'Erro ao carregar logo do escritório.' });
  }
}

/** POST /api/escritorio/marca/preview — PDF de prévia com o rascunho do formulário. */
async function previewMarca(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const marcaSvc = require('../modulos/cps/marca-escritorio.service');
    const buffer = await marcaSvc.gerarPreviewPdf(req.body || {}, req.tenant?.slug);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="preview-marca-escritorio.pdf"');
    return res.send(buffer);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) logger.error('ESCRITORIO_MARCA_PREVIEW', err.message, req);
    return res.status(status).json({ error: err.message || 'Erro ao gerar preview.' });
  }
}

module.exports = {
  status,
  formulario,
  salvar,
  salvarAmbiente,
  testar,
  remover,
  config,
  salvarConsultor,
  testarConsultorChave,
  getMarca,
  getMarcaLogo,
  salvarMarca,
  previewMarca,
};
