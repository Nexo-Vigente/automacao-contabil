/**
 * Rotas fiscais — Serpro Integra Contador.
 * Base: /api/fiscal
 *
 * Auditoria (docs/status) → /fiscal/auditoria/* (módulo `auditoria`).
 * Transmissão SN/LP/MEI → /fiscal/pgdas|apuracao|mei|das (módulos de regime).
 */
const express = require('express');
const fiscalController = require('../controllers/fiscal.controller');
const fiscalAuditoriaRoutes = require('./fiscal-auditoria.routes');
const siegController = require('../controllers/sieg.controller');
const { exigirModuloEmpresa } = require('../middleware/empresaModulo.middleware');

const router = express.Router();

router.use('/situacao/:empresaId', exigirModuloEmpresa('situacao'));
router.use('/caixa-postal/:empresaId', exigirModuloEmpresa('caixa-postal'));
for (const prefixo of ['das-painel', 'pgdas-declaracao', 'pgdas-preparar', 'pgdas-declarar', 'pgdas-guia', 'pgdas-previa-pdf', 'das', 'das-cobranca', 'das-processo', 'pgdas']) {
  router.use(`/${prefixo}/:empresaId`, exigirModuloEmpresa('simples'));
}
router.use('/apuracao/:empresaId', exigirModuloEmpresa('lucro'));
router.use('/efd-contribuicoes/:empresaId', exigirModuloEmpresa('lucro'));
router.use('/mei/:empresaId', exigirModuloEmpresa('mei'));
router.use('/nfse/:empresaId', exigirModuloEmpresa('notas'));

router.use('/auditoria', fiscalAuditoriaRoutes);

// Lote SIEG executado no servidor (a tela só acompanha). Fica antes das
// rotas /faturamento/:empresaId/* para "sieg-lote" nunca ser lido como empresa;
// o prefixo /fiscal/faturamento mantém o gate do módulo faturamento.
router.get('/faturamento/sieg-lote/atual', siegController.loteAtual);
router.get('/faturamento/sieg-lote/historico', siegController.loteHistorico);
router.post('/faturamento/sieg-lote', siegController.loteIniciar);
router.get('/faturamento/sieg-lote/:loteId', siegController.loteObter);
router.delete('/faturamento/sieg-lote/:loteId', siegController.loteExcluir);
router.post('/faturamento/sieg-lote/:loteId/parar', siegController.loteParar);
router.post('/faturamento/sieg-lote/:loteId/corrigir', siegController.loteCorrigir);

router.get('/status', fiscalController.statusConfig);
router.get('/serpro-consumo-hoje', fiscalController.serproConsumoHoje);
router.get('/situacao/:empresaId', fiscalController.consultarSituacao);
router.get('/caixa-postal/:empresaId/resumo', fiscalController.caixaPostalResumo);
router.get('/caixa-postal/:empresaId/mensagens', fiscalController.caixaPostalMensagens);
router.get('/caixa-postal/:empresaId/mensagens/:isn', fiscalController.caixaPostalDetalhe);
router.post('/caixa-postal/:empresaId/mensagens/:isn/lida', fiscalController.caixaPostalConfirmarLeitura);
router.get('/das-painel/:empresaId', fiscalController.painelDas);
router.get('/pgdas-declaracao/:empresaId', fiscalController.pgdasDeclaracaoRecibo);
router.get('/pgdas-preparar/:empresaId', fiscalController.pgdasPreparar);
router.post('/pgdas-declarar/:empresaId', fiscalController.pgdasDeclarar);
router.get('/pgdas-guia/:empresaId', fiscalController.pgdasGuiaDownload);
router.post('/pgdas-previa-pdf/:empresaId', fiscalController.pgdasPreviaPdf);
router.get('/das/:empresaId/extrato', fiscalController.extratoDas);
router.get('/das/:empresaId', fiscalController.gerarDas);
router.post('/das-cobranca/:empresaId', fiscalController.dasCobranca);
router.post('/das-processo/:empresaId', fiscalController.dasProcesso);
router.post('/nfse/:empresaId', fiscalController.emitirNfse);

router.get('/faturamento/cobertura-rbt12', fiscalController.faturamentoCoberturaRbt12);
router.get('/faturamento/resumo-carteira', fiscalController.faturamentoResumoCarteira);
router.get('/faturamento/:empresaId/curvas', fiscalController.faturamentoCurvas);
router.get('/faturamento/:empresaId/painel-analitico', fiscalController.faturamentoPainelAnalitico);
router.get('/faturamento/:empresaId/relatorio-pdf', fiscalController.faturamentoRelatorioPdf);
router.get('/faturamento/:empresaId/chaves', fiscalController.faturamentoChavesImportadas);
router.get('/faturamento/:empresaId/ultima-competencia', fiscalController.faturamentoUltimaCompetencia);
router.get('/faturamento/:empresaId', fiscalController.faturamentoListar);
router.post('/faturamento/:empresaId/preview-xml', fiscalController.faturamentoPreviewXml);
router.post('/faturamento/:empresaId/preview-import', fiscalController.faturamentoPreviewImport);
router.post('/faturamento/:empresaId/confirm-import', fiscalController.faturamentoConfirmarImport);
router.post('/faturamento/:empresaId/import-xml', fiscalController.faturamentoImportXml);
router.post('/faturamento/:empresaId/manual', fiscalController.faturamentoManual);
router.get('/faturamento/:empresaId/importacoes', fiscalController.faturamentoImportacoesListar);
router.get('/faturamento/:empresaId/importacoes/:sessaoId', fiscalController.faturamentoImportacaoDetalhe);
router.get('/faturamento/:empresaId/importacoes/:sessaoId/arquivo/:id/xml', fiscalController.faturamentoImportacaoArquivoXml);
router.post('/faturamento/:empresaId/sync-pgdas', fiscalController.faturamentoSyncPgdas);
router.post('/faturamento/:empresaId/preview-api', fiscalController.faturamentoPreviewApi);
router.post('/faturamento/:empresaId/importar-api', fiscalController.faturamentoImportarApi);
// Cofre de XMLs da SIEG (chip "API SIEG").
router.post('/faturamento/:empresaId/preview-sieg', siegController.preview);
router.post('/faturamento/:empresaId/importar-sieg', siegController.importar);
router.get('/faturamento/:empresaId/sieg-progresso/:jobId', siegController.progresso);
router.post('/faturamento/:empresaId/sieg-abortar/:jobId', siegController.abortar);
router.get('/faturamento/:empresaId/sieg-auditoria', siegController.auditoria);
router.delete('/faturamento/:empresaId/notas/:notaId', fiscalController.faturamentoExcluir);
router.get('/faturamento/:empresaId/notas/:notaId', fiscalController.faturamentoBuscarNota);
router.patch('/faturamento/:empresaId/notas/:notaId/tributacao', fiscalController.faturamentoMarcarTributacao);
router.patch('/faturamento/:empresaId/tributacao-mes', fiscalController.faturamentoMarcarTributacao);

// Agregador do hub: empresa + certificado + apuração + dctfweb + auditoria + mit numa resposta.
router.get('/empresa-hub/:empresaId', fiscalController.empresaHubBootstrap);

router.post('/apuracao/:empresaId', fiscalController.apuracaoExecutar);
router.post('/apuracao/:empresaId/iss-aliquota', fiscalController.apuracaoDefinirIssAliquota);
router.get('/apuracao/:empresaId/relatorio-pdf', fiscalController.apuracaoRelatorioPdf);
router.get('/apuracao/:empresaId/salva', fiscalController.apuracaoBuscarSalva);
router.get('/apuracao/:empresaId/mit-json', fiscalController.apuracaoMitJson);
router.get('/apuracao/:empresaId/mit-lista', fiscalController.apuracaoMitLista);
router.get('/apuracao/:empresaId/mit-consulta', fiscalController.apuracaoMitConsulta);
router.post('/apuracao/:empresaId/transmitir-mit', fiscalController.apuracaoTransmitirMit);
router.post('/apuracao/:empresaId/transmitir-dctfweb', fiscalController.apuracaoTransmitirDctfweb);
router.get('/apuracao/:empresaId/dctfweb-status', fiscalController.apuracaoDctfwebStatus);
router.post('/apuracao/:empresaId/gerar-guia-dctfweb', fiscalController.apuracaoGerarGuiaDctfweb);
router.get('/apuracao/:empresaId/dctfweb-download', fiscalController.apuracaoDownloadDctfweb);

router.get('/pgdas/:empresaId/receitas-opcao', fiscalController.pgdasReceitasOpcaoObter);
router.put('/pgdas/:empresaId/receitas-opcao', fiscalController.pgdasReceitasOpcaoSalvar);
router.get('/pgdas/:empresaId/receitas-brutas', fiscalController.pgdasReceitasBrutasDeclaracao);
router.get('/pgdas/:empresaId/folha-anterior', fiscalController.pgdasFolhaAnteriorObter);
router.put('/pgdas/:empresaId/folha-anterior', fiscalController.pgdasFolhaAnteriorSalvar);
router.get('/pgdas/:empresaId/folha-historico', fiscalController.pgdasFolhaHistoricoObter);
router.put('/pgdas/:empresaId/folha-historico', fiscalController.pgdasFolhaHistoricoSalvar);
router.get('/pgdas/:empresaId/regime-apuracao', fiscalController.pgdasRegimeApuracaoPainel);
router.get('/pgdas/:empresaId/regime-apuracao/consulta', fiscalController.pgdasRegimeApuracaoConsulta);
router.get('/pgdas/:empresaId/defis', fiscalController.pgdasDefisPainel);
router.get('/pgdas/:empresaId/defis/preparar', fiscalController.pgdasDefisPreparar);
router.post('/pgdas/:empresaId/defis/transmitir', fiscalController.pgdasDefisTransmitir);
router.get('/pgdas/:empresaId/defis/documentos', fiscalController.pgdasDefisDocumentos);

router.post('/mei/:empresaId/gerar-guia', fiscalController.meiGerarGuia);
router.post('/mei/:empresaId/ccmei', fiscalController.meiEmitirCcmei);
router.get('/mei/:empresaId/dasn', fiscalController.meiConsultarDasn);
router.post('/mei/:empresaId/dasn/transmitir', fiscalController.meiTransmitirDasn);

router.get('/efd-contribuicoes/:empresaId', fiscalController.efdContribuicoesGerar);

router.get('/dashboard-agenda', fiscalController.dashboardAgenda);
router.get('/obrigacoes-mes', fiscalController.obrigacoesMesListar);
router.get('/carteira-ano', fiscalController.carteiraAnoListar);
router.get('/carteira-enrich', fiscalController.carteiraEnriquecer);
router.patch('/obrigacoes-mes/:empresaId', fiscalController.obrigacoesMesAtualizar);

module.exports = router;
