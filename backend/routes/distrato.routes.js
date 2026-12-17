/**
 * Distrato de prestação de serviços contábeis (contratante × contador anterior).
 * Base: /api/distrato
 */
const express = require('express');
const distratoController = require('../controllers/distrato.controller');

const router = express.Router();

router.post('/preview', distratoController.preview);
router.post('/pdf', distratoController.pdf);

module.exports = router;
