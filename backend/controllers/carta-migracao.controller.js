/**
 * Carta de solicitação de documentação (migração) — não altera o fluxo de distrato formal.
 */
const empresasService = require('../services/empresas.service');
const cartaMigracaoService = require('../services/carta-migracao.service');
const cpsService = require('../modulos/cps/cps.service');
const logger = require('../utils/logger');

function safeFilenamePart(s) {
  return String(s || 'carta').replace(/[^\w.-]+/g, '_').slice(0, 80);
}

async function preview(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const eid = parseInt(req.body?.empresa_id, 10);
  if (isNaN(eid)) {
    return res.status(400).json({ error: 'empresa_id inválido.' });
  }
  try {
    const empresa = await empresasService.buscarPorId(eid, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const text = cartaMigracaoService.buildCartaTexto({ empresa, payload: req.body || {} });
    return res.json({ text });
  } catch (err) {
    logger.error('CARTA_MIGRACAO_PREVIEW', err.message, req);
    return res.status(500).json({ error: err.message || 'Erro ao gerar carta.' });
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
      text = cartaMigracaoService.buildCartaTexto({ empresa, payload: req.body || {} });
    }

    const buffer = await cartaMigracaoService.generatePdfBuffer(text, req.tenant?.slug);
    const cnpjPart = safeFilenamePart(cpsService.formatCnpj(empresa.cnpj).replace(/\D/g, ''));
    const fname = `Carta-documentacao-${cnpjPart}-${new Date().toISOString().slice(0, 10)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    return res.send(Buffer.from(buffer));
  } catch (err) {
    logger.error('CARTA_MIGRACAO_PDF', err.message, req);
    return res.status(500).json({ error: err.message || 'Erro ao gerar PDF.' });
  }
}

module.exports = {
  preview,
  pdf,
};
