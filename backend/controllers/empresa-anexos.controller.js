/**
 * Controller: anexos gerais por empresa.
 */
const empresaAnexosService = require('../services/empresa-anexos.service');
const logger = require('../utils/logger');

async function listar(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    if (isNaN(empresaId)) return res.status(400).json({ error: 'ID da empresa inválido.' });
    const lista = await empresaAnexosService.listar(empresaId, userId);
    return res.json(lista);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('EMPRESA_ANEXOS_LISTAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao listar anexos.' });
  }
}

async function enviar(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    if (isNaN(empresaId)) return res.status(400).json({ error: 'ID da empresa inválido.' });
    const { filename, contentBase64, mimeType, descricao } = req.body || {};
    const anexo = await empresaAnexosService.enviar(empresaId, userId, {
      filename,
      contentBase64,
      mimeType,
      descricao,
    });
    logger.request(req, 'EMPRESA_ANEXOS_ENVIAR', [
      `Empresa ID: ${empresaId}`,
      `Anexo ID: ${anexo.id}`,
      `Arquivo: ${anexo.nome_arquivo}`,
    ]);
    return res.status(201).json(anexo);
  } catch (err) {
    if (err.status === 400 || err.status === 404 || err.status === 413 || err.status === 415) {
      return res.status(err.status).json({ error: err.message });
    }
    logger.error('EMPRESA_ANEXOS_ENVIAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao enviar anexo.' });
  }
}

async function download(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    const anexoId = parseInt(req.params.anexoId, 10);
    if (isNaN(empresaId) || isNaN(anexoId)) return res.status(400).json({ error: 'ID inválido.' });
    const { row, buf } = await empresaAnexosService.buscarArquivo(empresaId, anexoId, userId);
    const nome = encodeURIComponent(row.nome_arquivo).replace(/['()]/g, escape);
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${nome}`);
    res.setHeader('Content-Length', buf.length);
    return res.send(buf);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('EMPRESA_ANEXOS_DOWNLOAD', err.message, req);
    return res.status(500).json({ error: 'Erro ao baixar anexo.' });
  }
}

async function excluir(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    const anexoId = parseInt(req.params.anexoId, 10);
    if (isNaN(empresaId) || isNaN(anexoId)) return res.status(400).json({ error: 'ID inválido.' });
    await empresaAnexosService.excluir(empresaId, anexoId, userId);
    logger.request(req, 'EMPRESA_ANEXOS_EXCLUIR', [`Anexo ID: ${anexoId}`]);
    return res.status(204).send();
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('EMPRESA_ANEXOS_EXCLUIR', err.message, req);
    return res.status(500).json({ error: 'Erro ao excluir anexo.' });
  }
}

module.exports = {
  listar,
  enviar,
  download,
  excluir,
};
