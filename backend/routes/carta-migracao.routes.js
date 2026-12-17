/**
 * Carta de solicitação de documentação ao contador anterior.
 * Base: /api/carta-migracao
 */
const express = require('express');
const cartaMigracaoController = require('../controllers/carta-migracao.controller');

const router = express.Router();

router.post('/preview', cartaMigracaoController.preview);
router.post('/pdf', cartaMigracaoController.pdf);

module.exports = router;
