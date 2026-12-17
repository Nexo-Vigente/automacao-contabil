/**
 * Rotas: Agenda tributária (ato declaratório + obrigações por mês).
 * Base path: /api/agenda
 */
const express = require('express');
const agendaController = require('../controllers/agenda.controller');
const { validateJWT } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/mes', agendaController.getMes);
router.get('/declaracoes-por-regime', agendaController.getDeclaracoesPorRegime);
router.get('/meses', agendaController.getMesesDisponiveis);
router.get('/lista', agendaController.getLista);
// /agenda é público na CAMADA 6 do app.js (página /agenda não exige login),
// mas /solicitar dispara um processo pesado (fetch-agenda-oficial.js) — exige JWT aqui,
// dentro do router, sem tornar o prefixo /agenda inteiro protegido.
router.post('/solicitar', validateJWT, agendaController.solicitar);

module.exports = router;
