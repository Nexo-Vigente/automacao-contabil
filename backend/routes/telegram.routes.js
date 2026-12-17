/**
 * Rotas Telegram — robô de obrigações (multi-tenant).
 */
const express = require('express');
const telegramController = require('../controllers/telegram.controller');

const router = express.Router();

router.get('/config', telegramController.obter);
router.put('/config', telegramController.salvar);
router.post('/test', telegramController.testar);
router.get('/digest/preview', telegramController.previewDigest);

module.exports = router;
