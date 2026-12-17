/**
 * Rotas da Reforma Tributária (motor de simulação).
 */
const express = require('express');
const controller = require('../controllers/reforma.controller');

const router = express.Router();

router.post('/simular', controller.simular);
router.get('/parametros', controller.parametros);
router.get('/empresa/:empresaId/dados', controller.dadosEmpresa);
router.get('/empresa/:empresaId/documento', controller.documento);
router.get('/empresa/:empresaId/documento-html', controller.documentoHtml);
router.get('/empresa/:empresaId/documento-html-v3', controller.documentoHtmlV3);
router.post('/empresa/:empresaId/documento-html-v3/recarregar', controller.recarregarDocumentoHtmlV3);
router.get('/empresa/:empresaId/documento-v3', controller.documentoV3Pdf);
router.post('/empresa/:empresaId/lucro-presumido/simular', controller.simularLucroPresumido);
router.get('/empresa/:empresaId/auditoria-resumo', controller.auditoriaResumo);
router.post('/empresa/:empresaId/auditoria-resumo', controller.auditoriaResumo);
router.get('/empresa/:empresaId/comunicado', controller.comunicado);
router.get('/empresa/:empresaId/comunicado-html', controller.comunicadoHtml);
router.get('/empresa/:empresaId/relatorio', controller.relatorio);
router.post('/empresa/:empresaId/config', controller.salvarConfig);
router.get('/empresa/:empresaId/cnpj-tech', controller.buscarCnpjTech);
router.put('/empresa/:empresaId/cnpj-tech', controller.salvarCnpjTech);
router.get('/empresa/:empresaId/cnpj-tecnico/catalogos', controller.catalogosCnpjTecnico);
router.post('/empresa/:empresaId/cnpj-tecnico/simular', controller.simularCnpjTecnico);

module.exports = router;
