/**
 * Rotas CNAE: pesquisa por texto e busca por código.
 * Base: /api/cnae
 */
const express = require('express');
const cnaeController = require('../controllers/cnae.controller');

const router = express.Router();

router.get('/', cnaeController.pesquisar);
router.get('/anexo-simples', cnaeController.anexoSimples);
router.get('/catalogo', cnaeController.catalogo);
router.get('/:codigo', cnaeController.buscarPorCodigo);

module.exports = router;
