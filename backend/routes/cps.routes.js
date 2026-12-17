/**
 * CPS — Contrato de Prestação de Serviços
 * Base: /api/cps
 */
const express = require('express');
const cpsController = require('../controllers/cps.controller');

const router = express.Router();

router.get('/plans', cpsController.listarPlanos);
router.get('/contador-servicos', cpsController.listarServicosContador);
router.post('/preview', cpsController.preview);
router.post('/pdf', cpsController.pdf);

module.exports = router;
