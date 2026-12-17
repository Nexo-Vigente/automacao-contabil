/**
 * Rotas: Receita Federal (consulta CNPJ).
 * Base path: /api/receita
 */
const express = require('express');
const receitaController = require('../controllers/receita.controller');

const router = express.Router();

router.get('/cnpj/:cnpj', receitaController.consultarCnpj);
router.post('/cnpj-pdf', receitaController.consultarCnpjPdf);

module.exports = router;
