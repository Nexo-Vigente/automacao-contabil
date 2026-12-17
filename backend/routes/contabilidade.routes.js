/**
 * Rotas contabilidade — base /api/contabilidade
 */
const express = require('express');
const contabilidadeController = require('../controllers/contabilidade.controller');

const router = express.Router();

router.get('/carteira-ano', contabilidadeController.carteiraAno);

router.get('/:empresaId/pipeline', contabilidadeController.pipeline);
router.get('/:empresaId/plano-contas', contabilidadeController.listarPlano);
router.post('/:empresaId/plano-contas', contabilidadeController.criarContaPlano);
// rotas literais antes das com :contaId — senão 'sugerir-codigo'/'subconta' cairiam no param
router.get('/:empresaId/plano-contas/sugerir-codigo', contabilidadeController.sugerirCodigoPlano);
router.post('/:empresaId/plano-contas/subconta', contabilidadeController.criarSubcontaPlano);
router.patch('/:empresaId/plano-contas/:contaId', contabilidadeController.atualizarContaPlano);
router.patch('/:empresaId/plano-contas/:contaId/renomear', contabilidadeController.renomearContaPlano);
router.get('/:empresaId/plano-contas/:contaId/uso', contabilidadeController.usoContaPlano);
router.post('/:empresaId/plano-contas/:contaId/inativar', contabilidadeController.inativarContaPlano);
router.post('/:empresaId/plano-contas/inicializar', contabilidadeController.inicializarPlano);

router.get('/:empresaId/contas-bancarias', contabilidadeController.listarContasBanco);
router.post('/:empresaId/contas-bancarias', contabilidadeController.criarContaBanco);

router.get('/:empresaId/lancamentos', contabilidadeController.listarLancamentos);
router.get('/:empresaId/lancamentos/:lancamentoId/origem', contabilidadeController.detalharOrigemLancamento);
router.post('/:empresaId/lancamentos', contabilidadeController.criarLancamento);
router.patch('/:empresaId/lancamentos/:lancamentoId', contabilidadeController.atualizarLancamento);
router.post('/:empresaId/lancamentos/:lancamentoId/estornar', contabilidadeController.estornarLancamento);
router.post('/:empresaId/lancamentos/:lancamentoId/pagar', contabilidadeController.pagarLancamento);
router.post('/:empresaId/lancamentos/pagar-todos', contabilidadeController.pagarLancamentosDoPeriodo);

router.post('/:empresaId/extrato/import', contabilidadeController.importarExtrato);
router.get('/:empresaId/extrato/resumo', contabilidadeController.resumoExtrato);
router.get('/:empresaId/extrato/movimentos', contabilidadeController.listarExtrato);
router.post('/:empresaId/extrato/classificar', contabilidadeController.classificarExtrato);
router.get('/:empresaId/extrato/sugestoes', contabilidadeController.listarSugestoesExtrato);
router.post('/:empresaId/extrato/sugestoes/confirmar-todos', contabilidadeController.confirmarTodasSugestoes);
router.post('/:empresaId/extrato/sugestoes/:movId/confirmar', contabilidadeController.confirmarSugestao);
router.post('/:empresaId/extrato/selecionados/aplicar-conta', contabilidadeController.aplicarContaExtratoSelecionados);
router.post('/:empresaId/extrato/selecionados/confirmar', contabilidadeController.confirmarExtratoSelecionados);
router.patch('/:empresaId/extrato/selecionados/valuation', contabilidadeController.definirValuationExtratoSelecionados);
router.post('/:empresaId/extrato/processar-pendentes', contabilidadeController.processarExtratoPendentes);
router.post('/:empresaId/extrato/classificar/iniciar', contabilidadeController.iniciarClassificacaoExtrato);
router.get('/:empresaId/extrato/classificar/progresso', contabilidadeController.progressoClassificacaoExtrato);
router.post('/:empresaId/extrato/classificar/parar', contabilidadeController.pararClassificacaoExtrato);
router.post('/:empresaId/extrato/gerar-lancamentos', contabilidadeController.gerarLancamentosExtrato);
router.delete('/:empresaId/extrato', contabilidadeController.limparExtratoOfx);

router.post('/:empresaId/periodo/fechar', contabilidadeController.fecharPeriodo);
router.post('/:empresaId/periodo/reabrir', contabilidadeController.reabrirPeriodo);
router.get('/:empresaId/periodo/diagnostico', contabilidadeController.diagnosticoFechamento);

router.get('/:empresaId/perfil', contabilidadeController.obterPerfilContabil);
router.put('/:empresaId/perfil', contabilidadeController.salvarPerfilContabil);
router.get('/:empresaId/abertura', contabilidadeController.statusAbertura);
router.put('/:empresaId/abertura', contabilidadeController.salvarAbertura);
router.post('/:empresaId/abertura/:implantacaoId/postar', contabilidadeController.postarAbertura);

router.get('/:empresaId/titulos', contabilidadeController.listarTitulos);
router.get('/:empresaId/titulos/aging', contabilidadeController.agingTitulos);
router.post('/:empresaId/titulos/match-ofx', contabilidadeController.sugerirTituloOfx);
router.post('/:empresaId/titulos/:tituloId/baixar', contabilidadeController.baixarTitulo);

router.post('/:empresaId/estoque/cmv', contabilidadeController.executarCmv);
router.put('/:empresaId/estoque/conversao', contabilidadeController.salvarConversaoEstoque);
router.get('/:empresaId/imobilizado', contabilidadeController.listarImobilizado);
router.post('/:empresaId/imobilizado', contabilidadeController.cadastrarImobilizado);
router.post('/:empresaId/imobilizado/depreciar', contabilidadeController.depreciarCompetencia);
router.post('/:empresaId/encerramento/anual', contabilidadeController.encerrarAno);
router.post('/:empresaId/encerramento/anual/reverter', contabilidadeController.reverterEncerramentoAno);
router.get('/:empresaId/calibracao/diagnostico', contabilidadeController.diagnosticoCalibracao);
router.post('/:empresaId/calibracao/sombra', contabilidadeController.simularCalibracao);

router.get('/:empresaId/integracao/status', contabilidadeController.statusIntegracao);
router.post('/:empresaId/integracao/notas/:sentido/:fonte', contabilidadeController.importarNotasPorFonte);
router.post('/:empresaId/integracao/auditoria/:fonte', contabilidadeController.importarAuditoriaDocumental);
router.post('/:empresaId/integracao/documental-completo', contabilidadeController.executarFluxoDocumental);
router.post('/:empresaId/integracao/faturamento', contabilidadeController.importarFaturamento);
router.post('/:empresaId/integracao/entradas', contabilidadeController.importarEntradas);
router.post('/:empresaId/integracao/das-estimado', contabilidadeController.importarDasEstimado);
router.post('/:empresaId/integracao/prolabore-estimado', contabilidadeController.importarProlaboreEstimado);
router.post('/:empresaId/integracao/prolabore-configurado', contabilidadeController.importarProlaboreConfigurado);
router.post('/:empresaId/integracao/fiscal', contabilidadeController.importarFiscal);
router.post('/:empresaId/integracao/prolabore', contabilidadeController.importarProlabore);
router.post('/:empresaId/integracao/despesas-fixas', contabilidadeController.cadastrarDespesaFixa);
router.post('/:empresaId/integracao/despesas-fixas/:chave/lancar', contabilidadeController.provisionarDespesaFixa);
router.post('/:empresaId/integracao/fluxo-completo', contabilidadeController.executarFluxoCompleto);
router.post('/:empresaId/integracao/fluxo-completo/stream', contabilidadeController.executarFluxoCompletoStream);
router.post('/:empresaId/conciliacao/executar', contabilidadeController.conciliar);

router.get('/:empresaId/relatorios/balancete', contabilidadeController.balancete);
router.get('/:empresaId/relatorios/balancete-cliente', contabilidadeController.balanceteCliente);
router.get('/:empresaId/relatorios/balancete-sped', contabilidadeController.balanceteSped);
router.get('/:empresaId/relatorios/resumo-despesas', contabilidadeController.resumoDespesas);
router.get('/:empresaId/relatorios/dre', contabilidadeController.dre);
router.get('/:empresaId/relatorios/balancete-dominio', contabilidadeController.balanceteDominio);
router.get('/:empresaId/relatorios/balanco', contabilidadeController.balancoPatrimonial);
router.get('/:empresaId/relatorios/razao', contabilidadeController.razao);
router.get('/:empresaId/relatorios/html/:tipo', contabilidadeController.relatorioHtml);
router.get('/:empresaId/relatorios/pdf/:tipo', contabilidadeController.relatorioPdf);

router.delete('/:empresaId/dados', contabilidadeController.limparDados);

module.exports = router;
