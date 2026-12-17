/**
 * Rotas do Pipeline de Execução Mensal.
 * GET /api/pipeline/status?ano=YYYY&mes=MM
 */
const express = require('express');
const pipelineController = require('../controllers/pipeline.controller');

const router = express.Router();

router.get('/status', pipelineController.statusPipeline);

module.exports = router;
