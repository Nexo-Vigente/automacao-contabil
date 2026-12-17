/**
 * Rotas — escritório responsável (contratante Serpro).
 * Base: /api/escritorio
 */
const express = require('express');
const escritorioController = require('../controllers/escritorio.controller');
const siegController = require('../controllers/sieg.controller');

const router = express.Router();

// Chave da API SIEG do escritório (write-only; nunca volta ao front).
router.get('/sieg', siegController.status);
router.post('/sieg', siegController.salvar);
router.delete('/sieg', siegController.remover);
router.post('/sieg/testar', siegController.testarConexao);

router.put('/consultor', escritorioController.salvarConsultor);
router.post('/consultor/testar', escritorioController.testarConsultorChave);
router.put('/ambiente', escritorioController.salvarAmbiente);
router.get('/config', escritorioController.config);
router.get('/marca', escritorioController.getMarca);
router.get('/marca/logo', escritorioController.getMarcaLogo);
router.put('/marca', escritorioController.salvarMarca);
router.post('/marca/preview', escritorioController.previewMarca);
router.get('/', escritorioController.status);
router.get('/formulario', escritorioController.formulario);
router.post('/', escritorioController.salvar);
router.post('/testar', escritorioController.testar);
router.delete('/', escritorioController.remover);

module.exports = router;
