/**
 * Rotas das notícias (jornal contábil/tributário).
 */
const express = require('express');
const controller = require('../controllers/noticias.controller');
const { validateJWT } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/cotacoes', controller.cotacoes);
router.get('/indicadores-economicos', controller.indicadoresEconomicos);
router.get('/', controller.listar);
router.post('/atualizar', validateJWT, controller.atualizar);
router.post('/digest', validateJWT, controller.digest);

module.exports = router;
