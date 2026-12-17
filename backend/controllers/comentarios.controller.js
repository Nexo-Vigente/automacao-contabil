/**
 * Controller: Comentários por empresa.
 */
const comentariosService = require('../services/comentarios.service');
const logger = require('../utils/logger');

async function listar(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    if (isNaN(empresaId)) return res.status(400).json({ error: 'ID da empresa inválido.' });
    const lista = await comentariosService.listar(empresaId, userId);
    return res.json(lista);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('COMENTARIOS_LISTAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao listar comentários.' });
  }
}

async function criar(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    if (isNaN(empresaId)) return res.status(400).json({ error: 'ID da empresa inválido.' });
    const { conteudo } = req.body || {};
    const comentario = await comentariosService.criar(empresaId, userId, conteudo);
    logger.request(req, 'COMENTARIOS_CRIAR', [
      `Empresa ID: ${empresaId}`,
      `Comentário ID: ${comentario.id}`,
    ]);
    return res.status(201).json(comentario);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('COMENTARIOS_CRIAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao criar comentário.' });
  }
}

async function atuar(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    const comentarioId = parseInt(req.params.comentarioId, 10);
    if (isNaN(empresaId) || isNaN(comentarioId)) return res.status(400).json({ error: 'ID inválido.' });
    const { conteudo } = req.body || {};
    const comentario = await comentariosService.atuar(empresaId, comentarioId, userId, conteudo);
    logger.request(req, 'COMENTARIOS_ATUAR', [`Comentário ID: ${comentarioId}`]);
    return res.json(comentario);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('COMENTARIOS_ATUAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao editar comentário.' });
  }
}

async function excluir(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const empresaId = parseInt(req.params.empresaId, 10);
    const comentarioId = parseInt(req.params.comentarioId, 10);
    if (isNaN(empresaId) || isNaN(comentarioId)) return res.status(400).json({ error: 'ID inválido.' });
    await comentariosService.excluir(empresaId, comentarioId, userId);
    logger.request(req, 'COMENTARIOS_EXCLUIR', [`Comentário ID: ${comentarioId}`]);
    return res.status(204).send();
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    logger.error('COMENTARIOS_EXCLUIR', err.message, req);
    return res.status(500).json({ error: 'Erro ao excluir comentário.' });
  }
}

module.exports = {
  listar,
  criar,
  atuar,
  excluir,
};
