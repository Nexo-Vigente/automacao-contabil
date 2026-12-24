/**
 * Financeiro — receita recorrente do escritório.
 * Base: /api/financeiro
 */
const express = require('express');
const financeiroController = require('../controllers/financeiro.controller');

const router = express.Router();

router.get('/resumo', financeiroController.resumo);
router.get('/recebiveis', financeiroController.recebiveis);
router.patch('/recebiveis/:chave', financeiroController.atualizarRecebivel);
router.put('/clientes/:empresaId/config', financeiroController.configurarCliente);
router.post('/recebiveis', financeiroController.criarRecebivel);
router.delete('/recebiveis/:chave', financeiroController.excluirRecebivel);

// Contas a pagar
router.get('/pagaveis', financeiroController.pagaveis);
router.post('/pagaveis/baixar-lote', financeiroController.baixarLote);
router.patch('/pagaveis/:chave', financeiroController.atualizarPagavel);
router.post('/despesas', financeiroController.criarDespesa);
router.put('/despesas/:id', financeiroController.atualizarDespesa);
router.delete('/despesas/:id', financeiroController.excluirDespesa);

module.exports = router;
