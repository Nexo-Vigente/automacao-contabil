/**
 * Rotas de notificações — digest Telegram + preview para o app.
 */
const express = require('express');
const controller = require('../controllers/notificacoes.controller');

const router = express.Router();

router.get('/digest/preview', controller.preview);
router.post('/digest/enviar', controller.enviar);

module.exports = router;
