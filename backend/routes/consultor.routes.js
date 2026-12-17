/**
 * Rotas do Consultor (IA). Montadas em /api/consultor pelo agregador.
 */
const express = require('express');
const consultorController = require('../controllers/consultor.controller');
const { consultorContext } = require('../middleware/consultorContext.middleware');
const { ipAllowlist } = require('../nucleo/seguranca/ip-allowlist');

const router = express.Router();

router.use(consultorContext);
router.use(ipAllowlist());

router.post('/mensagem', consultorController.mensagem);
router.get('/config', consultorController.config);
router.get('/uso', consultorController.uso);

// Sessões estilo Claude Code (Fase 5)
router.get('/conversas', consultorController.listarConversas);
router.post('/conversas', consultorController.criarConversa);
router.get('/conversas/:id/mensagens', consultorController.obterMensagensConversa);
router.patch('/conversas/:id', consultorController.renomearConversa);
router.delete('/conversas/:id', consultorController.apagarConversa);

router.get('/documentos', consultorController.listarDocumentos);
router.get('/documentos/:id/download', consultorController.downloadDocumento);
router.get('/auditoria-mes', consultorController.auditoriaMes);

module.exports = router;
