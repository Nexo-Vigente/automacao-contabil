/**
 * Rotas: Quadro Kanban.
 * Base path: /api/quadro
 */
const express = require('express');
const quadroController = require('../controllers/quadro.controller');

const router = express.Router();

router.get('/', quadroController.listarQuadro);
router.post('/', quadroController.criarColuna);
router.patch('/mover', quadroController.moverCartao);
router.patch('/reordenar', quadroController.reordenarColunas);

/* Etiquetas (antes de /:id para não capturar "etiquetas" como id) */
router.post('/cartoes', quadroController.criarCartaoVazio);
router.get('/cartoes/:cartaoId', quadroController.obterCartao);
router.patch('/cartoes/:cartaoId', quadroController.atualizarCartaoLivre);
router.delete('/cartoes/:cartaoId', quadroController.excluirCartao);
router.get('/cartoes/:cartaoId/comentarios', quadroController.listarComentariosCartao);
router.post('/cartoes/:cartaoId/comentarios', quadroController.criarComentarioCartao);
router.put('/cartoes/:cartaoId/comentarios/:comentarioId', quadroController.editarComentarioCartao);
router.delete('/cartoes/:cartaoId/comentarios/:comentarioId', quadroController.excluirComentarioCartao);
router.get('/etiquetas', quadroController.listarEtiquetas);
router.post('/etiquetas', quadroController.criarEtiqueta);
router.patch('/etiquetas/:id', quadroController.atualizarEtiqueta);
router.delete('/etiquetas/:id', quadroController.excluirEtiqueta);
router.post('/cartoes/:cartaoId/etiquetas/:etiquetaId', quadroController.adicionarEtiquetaCartao);
router.delete('/cartoes/:cartaoId/etiquetas/:etiquetaId', quadroController.removerEtiquetaCartao);

router.patch('/:quadroId/cartoes', quadroController.reordenarCartoes);
router.patch('/:id', quadroController.atualizarColuna);
router.delete('/:id', quadroController.excluirColuna);

module.exports = router;
