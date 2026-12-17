/**
 * Certificado digital A1 por empresa.
 */
const certificadoService = require('../modulos/serpro/empresa-certificado.service');
const logger = require('../utils/logger');

async function getStatus(req, res) {
  const empresaId = parseInt(req.params.id, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'ID inválido.' });
  }
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });

  try {
    const status = await certificadoService.getStatus(empresaId, userId);
    if (!status) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(status);
  } catch (err) {
    logger.error('EMPRESA_CERT_STATUS', err.message, req);
    return res.status(500).json({ error: 'Erro ao consultar certificado.' });
  }
}

async function salvar(req, res) {
  const empresaId = parseInt(req.params.id, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'ID inválido.' });
  }
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });

  const { pfxBase64, senha } = req.body || {};

  try {
    const status = await certificadoService.salvar(empresaId, userId, { pfxBase64, senha });
    logger.request(req, 'EMPRESA_CERT_SALVAR', [`Empresa ID: ${empresaId}`]);
    return res.status(201).json(status);
  } catch (err) {
    logger.error('EMPRESA_CERT_SALVAR', err.message, req);
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Erro ao salvar certificado.' });
  }
}

async function remover(req, res) {
  const empresaId = parseInt(req.params.id, 10);
  if (Number.isNaN(empresaId)) {
    return res.status(400).json({ error: 'ID inválido.' });
  }
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Usuário não autenticado.' });

  try {
    const result = await certificadoService.remover(empresaId, userId);
    if (!result) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(204).send();
  } catch (err) {
    logger.error('EMPRESA_CERT_REMOVER', err.message, req);
    return res.status(500).json({ error: 'Erro ao remover certificado.' });
  }
}

module.exports = {
  getStatus,
  salvar,
  remover,
};
