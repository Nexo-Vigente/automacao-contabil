/**
 * Rotas de Auditoria fiscal — docs/status/upload/sync de recibos.
 * Montadas em /api/fiscal/auditoria (entitlement `auditoria` no catálogo).
 *
 * Separadas de /fiscal/pgdas, /fiscal/apuracao e /fiscal/mei (transmissão Serpro
 * dos módulos simples / lucro_presumido / mei).
 */
const express = require('express');
const fiscalController = require('../controllers/fiscal.controller');

const router = express.Router();

// ── Simples Nacional ───────────────────────────────────────────────────────
// `sincronizar-todos` ANTES de `/:empresaId` — evita capturar o segmento errado.
router.post('/sn/sincronizar-todos', fiscalController.pgdasSincronizarTodos);
router.get('/sn/:empresaId', fiscalController.pgdasAuditoriaStatus);
router.get('/sn/:empresaId/download', fiscalController.pgdasDownloadAuditoria);
router.post('/sn/:empresaId/upload', fiscalController.pgdasUploadDoc);
router.post('/sn/:empresaId/sincronizar', fiscalController.pgdasSincronizar);
router.post('/sn/:empresaId/dispensar-esocial', fiscalController.pgdasDispensarEsocial);
router.post('/sn/:empresaId/dispensar-das-sem-faturamento', fiscalController.pgdasDispensarDasSemFaturamento);
router.post('/sn/:empresaId/dispensar-parcelamento', fiscalController.pgdasDispensarParcelamento);

// ── Lucro Presumido / Real ─────────────────────────────────────────────────
router.get('/lp/:empresaId', fiscalController.apuracaoAuditoriaStatus);
router.get('/lp/:empresaId/download', fiscalController.apuracaoDownloadAuditoria);
router.post('/lp/:empresaId/upload', fiscalController.apuracaoUploadDoc);
router.post('/lp/:empresaId/sincronizar-mit', fiscalController.apuracaoSincronizarMit);
router.post('/lp/:empresaId/dispensar-esocial', fiscalController.apuracaoDispensarEsocial);
router.post('/lp/:empresaId/dispensar-parcelamento', fiscalController.apuracaoDispensarParcelamento);
router.post('/lp/:empresaId/fechar', fiscalController.apuracaoFechar);

// ── MEI ────────────────────────────────────────────────────────────────────
// gerar-guia aqui (não em /fiscal/mei) → entitlement `auditoria` (pacote Cérebro).
router.get('/mei/:empresaId', fiscalController.meiAuditoriaStatus);
router.get('/mei/:empresaId/download', fiscalController.meiDownloadAuditoria);
router.post('/mei/:empresaId/upload', fiscalController.meiUploadDoc);
router.post('/mei/:empresaId/gerar-guia', fiscalController.meiGerarGuia);

// Registro interno de exceção documental; mesma autenticação/entitlement da Auditoria.
router.post('/:regime/:empresaId/impedimento', async (req, res) => {
  try {
    const data = await require('../modulos/auditoria/impedimento.service').registrar(req.user, {
      ...req.body, regime: req.params.regime, empresaId: Number(req.params.empresaId),
    });
    return res.json(data);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro ao registrar impedimento.' });
  }
});

module.exports = router;
