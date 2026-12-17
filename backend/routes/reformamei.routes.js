/**
 * Rotas Reforma-MEI — comunicado personalizado.
 */
const express = require('express');
const controller = require('../controllers/reformamei.controller');

const router = express.Router();

router.get('/empresa/:empresaId/dados', controller.dados);
router.get('/empresa/:empresaId/documento-html', controller.documentoHtml);
router.get('/empresa/:empresaId/documento', controller.documento);

module.exports = router;
