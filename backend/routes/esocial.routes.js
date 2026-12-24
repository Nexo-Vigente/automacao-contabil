/**
 * Rotas e-Social — /api/esocial
 */
const express = require('express');
const esocialController = require('../controllers/esocial.controller');
const { exigirModuloEmpresa } = require('../middleware/empresaModulo.middleware');

const router = express.Router();

router.use((req, res, next) => {
  const { resolveModoOperacao } = require('../modulos/esocial/esocial-transmissao.service');
  const modo = resolveModoOperacao();
  const solicitado = req.body?.modoOperacao || req.query?.modoOperacao;
  if (req.method !== 'GET' && solicitado && solicitado !== modo) {
    return res.status(409).json({ error: 'O ambiente do escritório mudou. Reabra a tela antes de continuar.' });
  }
  if (modo !== 'producao' && req.path.endsWith('/s1000-novo-periodo')) {
    return res.status(409).json({ error: 'Novo período de S-1000 exige o ambiente de Produção.' });
  }
  // A ausência de um modo no corpo jamais autoriza um envio em produção.
  if (req.body && modo === 'sandbox') req.body.modoOperacao = modo;
  if (req.query) req.query.modoOperacao = modo;
  next();
});

router.use('/empresas/:empresaId', exigirModuloEmpresa('esocial'));
router.use('/socios/:id', exigirModuloEmpresa('esocial', { socio: true }));

router.get('/config', esocialController.getConfig);
router.get('/empresas/:empresaId/empregador-config', esocialController.getEmpregadorConfig);
router.put('/empresas/:empresaId/empregador-config', esocialController.salvarEmpregadorConfig);
router.get('/empresas/:empresaId/cadastro-esocial', esocialController.getCadastroEmpresa);
router.get('/empresas/:empresaId/cadastro-esocial/evento/:passoId', esocialController.getEventoCadastroEmpresa);
router.post('/empresas/:empresaId/cadastro-esocial/verificar', esocialController.verificarCadastroEmpresa);
router.post('/empresas/:empresaId/cadastro-esocial/enviar', esocialController.enviarCadastroEmpresa);
router.post('/empresas/:empresaId/fechamento-esocial', esocialController.fecharCompetenciaEmpresa);
router.get('/empresas/:empresaId/prolabore-historico', esocialController.listarProlaboreHistoricoEmpresa);
router.get('/empresas/:empresaId/historico-folha', esocialController.getHistoricoFolha);
router.get('/empresas/:empresaId/avisos', esocialController.getAvisosEmpresa);
router.post('/empresas/:empresaId/cadastro-esocial/s1000-novo-periodo', esocialController.enviarS1000NovoPeriodo);
router.post('/empresas/:empresaId/historico-folha/consultar', esocialController.consultarHistoricoFolha);
router.get('/empresas/:empresaId/sem-movimento', esocialController.getSemMovimento);
router.get('/empresas/:empresaId/sem-movimento/recibo', esocialController.downloadReciboSemMovimento);
router.get('/empresas/:empresaId/sem-movimento/comprovante-pdf', esocialController.downloadComprovanteSemMovimento);
router.post('/empresas/:empresaId/sem-movimento/simular', esocialController.simularSemMovimento);
router.post('/empresas/:empresaId/sem-movimento/transmitir', esocialController.transmitirSemMovimento);
router.get('/socios', esocialController.listarSocios);
router.get('/socios/:id', esocialController.buscarSocio);
router.put('/socios/:id', esocialController.atualizarSocio);
router.get('/socios/:id/prolabore', esocialController.getProlabore);
router.post('/socios/:id/prolabore/calcular', esocialController.calcularProlabore);
router.post('/socios/:id/prolabore/avancar', esocialController.avancarProlabore);
router.get('/socios/:id/pipeline', esocialController.getPipeline);
router.post('/socios/:id/pipeline/executar', esocialController.executarPipeline);
router.post('/socios/:id/pipeline/reset', esocialController.resetPipelineCompetencia);
router.get('/socios/:id/pipeline/auditoria', esocialController.listarAuditoriaPipeline);
router.get('/socios/:id/pipeline/auditoria/:logId', esocialController.getAuditoriaDetalhe);

router.get('/empresas/:empresaId/dctf-folha/status', esocialController.dctfFolhaStatus);
router.post('/empresas/:empresaId/dctf-folha/transmitir', esocialController.dctfFolhaTransmitir);
router.post('/empresas/:empresaId/dctf-folha/gerar-guia', esocialController.dctfFolhaGerarGuia);
router.get('/empresas/:empresaId/dctf-folha/download', esocialController.dctfFolhaDownload);

module.exports = router;
