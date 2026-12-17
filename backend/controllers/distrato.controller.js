/**
 * Distrato — prévia de texto e PDF (cliente × contador anterior).
 */
const empresasService = require('../services/empresas.service');
const distratoService = require('../services/distrato.service');
const cpsService = require('../modulos/cps/cps.service');
const logger = require('../utils/logger');

function safeFilenamePart(s) {
  return String(s || 'distrato').replace(/[^\w.-]+/g, '_').slice(0, 80);
}

async function preview(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const eid = parseInt(req.body?.empresa_id, 10);
  if (isNaN(eid)) {
    return res.status(400).json({ error: 'empresa_id inválido.' });
  }
  try {
    distratoService.validatePayload(req.body || {});
    const empresa = await empresasService.buscarPorId(eid, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const text = distratoService.buildDistratoText({ empresa, payload: req.body || {} });
    return res.json({ text });
  } catch (err) {
    logger.error('DISTRATO_PREVIEW', err.message, req);
    const status = /Informe /.test(err.message) ? 400 : 500;
    return res.status(status).json({ error: err.message || 'Erro ao gerar distrato.' });
  }
}

async function pdf(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const eid = parseInt(req.body?.empresa_id, 10);
  if (isNaN(eid)) {
    return res.status(400).json({ error: 'empresa_id inválido.' });
  }
  try {
    const empresa = await empresasService.buscarPorId(eid, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });

    let text = typeof req.body?.contract_text === 'string' ? req.body.contract_text.trim() : '';
    if (!text) {
      distratoService.validatePayload(req.body || {});
      text = distratoService.buildDistratoText({ empresa, payload: req.body || {} });
    }

    const buffer = await distratoService.generatePdfBuffer(text, req.tenant?.slug);
    const cnpjPart = safeFilenamePart(cpsService.formatCnpj(empresa.cnpj).replace(/\D/g, ''));
    const fname = `Distrato-${cnpjPart}-${new Date().toISOString().slice(0, 10)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    return res.send(Buffer.from(buffer));
  } catch (err) {
    logger.error('DISTRATO_PDF', err.message, req);
    const status = /Informe /.test(err.message) ? 400 : 500;
    return res.status(status).json({ error: err.message || 'Erro ao gerar PDF.' });
  }
}

module.exports = {
  preview,
  pdf,
};
