'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const controller = require('../controllers/comunicados.controller');

const router = express.Router();
const iaLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Limite temporário da IA de Comunicados atingido. Aguarde alguns minutos.' },
});

router.get('/', controller.listar);
router.post('/', controller.criar);
router.post('/preview', controller.previewLive);
router.post('/modelos', controller.gravarModelo);
router.put('/modelos/:id', controller.gravarModelo);
router.post('/modelos/:id/aplicar', controller.aplicarModelo);
router.post('/modelos/:id/duplicar', controller.duplicarModelo);
router.get('/geracoes/:id/pdf', controller.baixarGeracao);
router.get('/:id', controller.buscar);
router.put('/:id', controller.atualizar);
router.post('/:id/salvar-modelo', controller.salvarModelo);
router.post('/:id/restaurar/:versaoId', controller.restaurar);
router.post('/:id/ia', iaLimiter, controller.ia);
router.get('/:id/preview', controller.preview);
router.post('/:id/pdf', controller.gerarPdf);

module.exports = router;
