/**
 * Rotas: cadastro de empresas.
 * Base path: /api/empresas
 */
const express = require('express');
const empresasController = require('../controllers/empresas.controller');
const comentariosController = require('../controllers/comentarios.controller');
const certificadoController = require('../controllers/empresa-certificado.controller');
const empresaAnexosController = require('../controllers/empresa-anexos.controller');
const pgdasPerfilController = require('../controllers/pgdas-perfil.controller');
const pgdasAtividadeController = require('../controllers/pgdas-atividade.controller');
const modulosImplementacaoController = require('../controllers/empresa-modulos-implementacao.controller');

const router = express.Router();

router.get('/', empresasController.listar);
router.post('/', empresasController.criar);
router.post('/lote/preview', empresasController.lotePreview);
router.post('/lote/aplicar', empresasController.loteAplicar);
router.post('/lote/aplicar-um', empresasController.loteAplicarUm);
router.get('/:empresaId/comentarios', comentariosController.listar);
router.post('/:empresaId/comentarios', comentariosController.criar);
router.put('/:empresaId/comentarios/:comentarioId', comentariosController.atuar);
router.delete('/:empresaId/comentarios/:comentarioId', comentariosController.excluir);
router.get('/:empresaId/pgdas-perfil', pgdasPerfilController.getPerfil);
router.post('/:empresaId/pgdas-perfil/gerar-estudo', pgdasPerfilController.gerarEstudo);
router.post('/:empresaId/pgdas-perfil/refinar-estudo', pgdasPerfilController.refinarEstudo);
router.put('/:empresaId/pgdas-perfil', pgdasPerfilController.confirmarPerfil);
router.post('/:empresaId/pgdas-atividade/analisar', pgdasAtividadeController.analisar);
router.post('/:empresaId/pgdas-atividade/aprovar', pgdasAtividadeController.aprovar);
router.get('/:id/obrigacoes', empresasController.getObrigacoes);
router.get('/:id/certificado', certificadoController.getStatus);
router.post('/:id/certificado', certificadoController.salvar);
router.delete('/:id/certificado', certificadoController.remover);
router.get('/:id/modulos-implementacao', modulosImplementacaoController.listar);
router.get('/:empresaId/anexos', empresaAnexosController.listar);
router.post('/:empresaId/anexos', empresaAnexosController.enviar);
router.get('/:empresaId/anexos/:anexoId/download', empresaAnexosController.download);
router.delete('/:empresaId/anexos/:anexoId', empresaAnexosController.excluir);
router.get('/:id', empresasController.buscarPorId);
router.put('/:id', empresasController.atualizar);
router.delete('/:id', empresasController.excluir);

module.exports = router;
