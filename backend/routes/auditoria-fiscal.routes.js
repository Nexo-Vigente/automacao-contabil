/**
 * Rotas — Auditoria Fiscal
 */
const express = require('express');
const controller = require('../controllers/auditoria-fiscal.controller');

const router = express.Router();

router.get('/status', controller.status);
router.get('/empresa/:empresaId/documento', controller.documento);
router.get('/empresa/:empresaId', controller.analisar);

module.exports = router;
