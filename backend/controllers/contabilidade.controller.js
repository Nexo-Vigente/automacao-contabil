/**
 * API contabilidade — extrato, lançamentos, pipeline, relatórios.
 */
const planoContasService = require('../modulos/contabilidade/plano-contas.service');
const contaBancariaService = require('../modulos/contabilidade/conta-bancaria.service');
const lancamentoService = require('../modulos/contabilidade/lancamento.service');
const extratoService = require('../modulos/contabilidade/extrato.service');
const extratoJob = require('../modulos/contabilidade/extrato-classificar-job');
const periodoService = require('../modulos/contabilidade/periodo-contabil.service');
const relatorioService = require('../modulos/contabilidade/relatorio.service');
const relatorioDominio = require('../modulos/contabilidade/relatorio-dominio.service');
const relatorioPdfService = require('../modulos/contabilidade/contabilidade-relatorio-pdf.service');
const { parsePeriodoRelatorio } = require('../modulos/contabilidade/relatorio-periodo.helpers');
const resetService = require('../modulos/contabilidade/reset.service');
const integracaoService = require('../modulos/contabilidade/integracao-contabil.service');
const conciliacaoService = require('../modulos/contabilidade/conciliacao.service');
const governancaService = require('../modulos/contabilidade/governanca-contabil.service');
const subledgerService = require('../modulos/contabilidade/subledger/subledger.service');
const lancamentoOrigemService = require('../modulos/contabilidade/lancamento-origem.service');
const estoqueService = require('../modulos/contabilidade/estoque/estoque.service');
const ciclos = require('../modulos/contabilidade/ciclos');
const { assertEmpresa } = require('../modulos/contabilidade/contabilidade.helpers');
const calibracaoService = require('../modulos/contabilidade/calibracao-contabil.service');
const logger = require('../utils/logger');

function userId(req) {
  return req.user?.id || req.userId;
}

function erroPublico(err, fallback = 'Não foi possível concluir a operação contábil.') {
  const mensagem = String(err?.message || '');
  if (err?.code === '23505' || /duplicate key|unique constraint/i.test(mensagem)) {
    return 'Este registro já existe. Atualize a tela para ver o estado atual.';
  }
  return mensagem || fallback;
}

function parseAnoMes(req) {
  const ano = Number(req.query.ano || req.body?.ano);
  const rawMes = req.query.mes ?? req.body?.mes;
  if (rawMes === 'todos' || rawMes === 'ano') return { ano, mes: 'todos' };
  const mes = Number(rawMes);
  return { ano, mes };
}

function parsePeriodoQuery(req) {
  return parsePeriodoRelatorio({
    ano: req.query.ano || req.body?.ano,
    anoInicio: req.query.anoInicio || req.body?.anoInicio,
    anoFim: req.query.anoFim || req.body?.anoFim,
    mes: req.query.mes ?? req.body?.mes,
    mesFim: req.query.mesFim ?? req.body?.mesFim,
  });
}

function periodoRelatorioReq(req) {
  return {
    ano: req.query.ano,
    anoInicio: req.query.anoInicio,
    anoFim: req.query.anoFim,
    mes: req.query.mes,
    mesFim: req.query.mesFim,
    formato: req.query.formato,
  };
}

async function carteiraAno(req, res) {
  try {
    const uid = userId(req);
    const ano = Number(req.query.ano) || new Date().getFullYear();
    const refMes = Number(req.query.refMes) || new Date().getMonth() + 1;
    const ids = String(req.query.ids || '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter(Boolean);
    const data = await periodoService.carteiraAno(uid, ids, ano, refMes);
    return res.json({ empresas: data });
  } catch (err) {
    logger.error('CTB_CARTEIRA', err.message, req);
    return res.status(500).json({ error: err.message || 'Erro na carteira contábil.' });
  }
}

async function pipeline(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const ano = Number(req.query.ano) || new Date().getFullYear();
    const refMes = Number(req.query.refMes) || new Date().getMonth() + 1;
    const data = await periodoService.pipelineAno(uid, empresaId, ano, refMes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_PIPELINE', err.message, req);
    return res.status(500).json({ error: err.message || 'Erro no pipeline.' });
  }
}

async function listarPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await planoContasService.listarPlano(uid, empresaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ contas: data });
  } catch (err) {
    logger.error('CTB_PLANO', err.message, req);
    return res.status(err.status || 500).json({ error: erroPublico(err, 'Erro ao carregar o plano de contas.') });
  }
}

async function criarContaPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await planoContasService.criarConta(uid, empresaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_CRIAR_CONTA_PLANO', err.message, req);
    return res.status(err.status || 400).json({ error: erroPublico(err) });
  }
}

async function atualizarContaPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const contaId = Number(req.params.contaId);
    const data = await planoContasService.atualizarConta(uid, empresaId, contaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_ATUALIZAR_CONTA_PLANO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

// sugerirCodigo/contarUsoConta recebem só empresaId, então o vínculo
// usuário → empresa é conferido aqui antes de qualquer leitura do tenant.
async function sugerirCodigoPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const empresa = await assertEmpresa(uid, empresaId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await planoContasService.sugerirCodigo(empresaId, {
      referencialCodigo: req.query.referencialCodigo || req.body?.referencialCodigo,
      paiCodigo: req.query.paiCodigo || req.body?.paiCodigo,
    });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_SUGERIR_CODIGO_CONTA', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function criarSubcontaPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await planoContasService.criarSubconta(uid, empresaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_CRIAR_SUBCONTA_PLANO', err.message, req);
    return res.status(err.status || 400).json({ error: erroPublico(err) });
  }
}

async function renomearContaPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const contaId = Number(req.params.contaId);
    const data = await planoContasService.renomearConta(uid, empresaId, contaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_RENOMEAR_CONTA_PLANO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function inativarContaPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const contaId = Number(req.params.contaId);
    const data = await planoContasService.inativarConta(uid, empresaId, contaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INATIVAR_CONTA_PLANO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function usoContaPlano(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const contaId = Number(req.params.contaId);
    const empresa = await assertEmpresa(uid, empresaId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await planoContasService.contarUsoConta(empresaId, contaId);
    return res.json(data);
  } catch (err) {
    logger.error('CTB_USO_CONTA_PLANO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function inicializarPlano(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    const data = await planoContasService.inicializarPlanoEmpresa(empresaId);
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INIT_PLANO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function listarContasBanco(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await contaBancariaService.listar(uid, empresaId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ contas: data });
  } catch (err) {
    logger.error('CTB_CONTA_BANCO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function criarContaBanco(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await contaBancariaService.criar(uid, empresaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_CRIAR_CONTA', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function listarLancamentos(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const ano = Number(req.query.ano);
    const rawMes = req.query.mes;
    const mes = rawMes === 'todos' ? 'todos' : Number(rawMes);
    const q = String(req.query.q || '').trim() || undefined;
    const limite = mes === 'todos' ? 800 : 300;
    const data = await lancamentoService.listar(uid, empresaId, { ano, mes, q, limite });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    // Faixa de procedência e módulo de cada linha: consultas em lote,
    // nunca uma por lançamento.
    const lancamentos = await lancamentoOrigemService.enriquecerLista(empresaId, data);
    return res.json({
      lancamentos,
      modulos: lancamentoOrigemService.contarModulos(lancamentos),
    });
  } catch (err) {
    logger.error('CTB_LANCAMENTOS', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function detalharOrigemLancamento(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const lancamentoId = Number(req.params.lancamentoId);
    const data = await lancamentoOrigemService.detalhar(uid, empresaId, lancamentoId);
    if (!data) return res.status(404).json({ error: 'Lançamento não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_LANC_ORIGEM', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function criarLancamento(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await lancamentoService.criar(uid, empresaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_CRIAR_LANC', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function atualizarLancamento(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const lancamentoId = Number(req.params.lancamentoId);
    const data = await lancamentoService.atualizar(uid, empresaId, lancamentoId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_ATUALIZAR_LANC', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function estornarLancamento(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const lancamentoId = Number(req.params.lancamentoId);
    const data = await lancamentoService.estornar(
      uid,
      empresaId,
      lancamentoId,
      req.body?.motivo
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_ESTORNAR_LANC', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function pagarLancamento(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const lancamentoId = Number(req.params.lancamentoId);
    const data = await lancamentoService.pagar(uid, empresaId, lancamentoId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(data.criado ? 201 : 200).json(data);
  } catch (err) {
    logger.error('CTB_PAGAR_LANC', err.message, req);
    return res.status(err.status || 400).json({ error: erroPublico(err, 'Erro ao registrar o pagamento.') });
  }
}

async function pagarLancamentosDoPeriodo(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await lancamentoService.pagarTodos(uid, empresaId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_PAGAR_LANCAMENTOS', err.message, req);
    return res.status(err.status || 400).json({ error: erroPublico(err, 'Erro ao registrar os pagamentos.') });
  }
}

async function importarExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { contaBancariaId, conteudo, conteudoBase64, arquivoNome, formato } = req.body || {};
    const data = await extratoService.importarArquivo(uid, empresaId, {
      contaBancariaId,
      conteudo,
      conteudoBase64,
      arquivoNome,
      formato,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_IMPORT_EXTRATO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

function parseFiltroExtrato(req) {
  const ano = Number(req.query.ano || req.body?.ano) || null;
  const mesRaw = req.query.mes ?? req.body?.mes;
  const mes = mesRaw === '' || mesRaw === 'todos' || mesRaw === '0' ? null : Number(mesRaw) || null;
  return { ano: ano || null, mes };
}

async function resumoExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const ano = Number(req.query.ano) || null;
    const data = await extratoService.resumoExtrato(uid, empresaId, { ano });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_RESUMO_EXTRATO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function listarExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseFiltroExtrato(req);
    const status = req.query.status || null;
    const limite = Number(req.query.limite) || 5000;
    const data = await extratoService.listarMovimentos(uid, empresaId, { ano, mes, status, limite });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ movimentos: data });
  } catch (err) {
    logger.error('CTB_LIST_EXTRATO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function classificarExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseFiltroExtrato(req);
    const data = await extratoService.classificarLote(uid, empresaId, { ano, mes });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CLASSIFICAR', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function listarSugestoesExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseFiltroExtrato(req);
    const data = await extratoService.listarSugestoes(uid, empresaId, { ano, mes });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_SUGESTOES', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function confirmarSugestao(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const movId = Number(req.params.movId);
    const { contaDebitoId, contaCreditoId } = req.body || {};
    const data = await extratoService.confirmarMovimento(uid, empresaId, movId, { contaDebitoId, contaCreditoId });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CONFIRMAR_SUG', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function confirmarTodasSugestoes(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseFiltroExtrato(req);
    const data = await extratoService.confirmarTodos(uid, empresaId, { ano, mes });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CONFIRMAR_TODAS', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function aplicarContaExtratoSelecionados(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { movimentoIds, contaClassificacaoId, confirmar } = req.body || {};
    const data = await extratoService.aplicarSelecionados(uid, empresaId, {
      movimentoIds, contaClassificacaoId, confirmar: confirmar === true,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_EXTRATO_APLICAR_LOTE', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function confirmarExtratoSelecionados(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { movimentoIds, overrides } = req.body || {};
    const data = await extratoService.confirmarSelecionados(uid, empresaId, { movimentoIds, overrides });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_EXTRATO_CONFIRMAR_LOTE', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function definirValuationExtratoSelecionados(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { movimentoIds, incluirValuation } = req.body || {};
    const data = await extratoService.definirValuationSelecionados(uid, empresaId, {
      movimentoIds, incluirValuation,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_EXTRATO_VALUATION_LOTE', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function iniciarClassificacaoExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const ano = Number(req.query.ano || req.body?.ano) || null;
    const empresa = await extratoService.resumoExtrato(uid, empresaId, { ano });
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = extratoJob.iniciar(uid, empresaId, { ano });
    return res.status(202).json(data);
  } catch (err) {
    logger.error('CTB_CLASSIF_INICIAR', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

function progressoClassificacaoExtrato(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    return res.json(extratoJob.estado(empresaId));
  } catch (err) {
    logger.error('CTB_CLASSIF_PROGRESSO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

function pararClassificacaoExtrato(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    return res.json(extratoJob.parar(empresaId));
  } catch (err) {
    logger.error('CTB_CLASSIF_PARAR', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function processarExtratoPendentes(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const ano = Number(req.query.ano || req.body?.ano) || null;
    const data = await extratoService.processarPendentes(uid, empresaId, { ano });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_PROCESSAR_EXTRATO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function gerarLancamentosExtrato(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseFiltroExtrato(req);
    const data = await extratoService.gerarLancamentos(uid, empresaId, { ano, mes });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_GERAR_LANC', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function fecharPeriodo(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await periodoService.fecharPeriodo(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_FECHAR', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function reabrirPeriodo(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await periodoService.reabrirPeriodo(uid, empresaId, ano, mes, req.body?.motivo);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_REABRIR', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function obterPerfilContabil(req, res) {
  try {
    const data = await governancaService.obterPerfil(userId(req), Number(req.params.empresaId));
    if (data === null) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ perfil: data });
  } catch (err) {
    logger.error('CTB_PERFIL', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function salvarPerfilContabil(req, res) {
  try {
    const data = await governancaService.salvarPerfil(
      userId(req),
      Number(req.params.empresaId),
      req.body || {}
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ perfil: data });
  } catch (err) {
    logger.error('CTB_PERFIL_SALVAR', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function statusAbertura(req, res) {
  try {
    const data = await governancaService.statusAbertura(userId(req), Number(req.params.empresaId));
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_ABERTURA_STATUS', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function salvarAbertura(req, res) {
  try {
    const data = await governancaService.salvarAbertura(
      userId(req),
      Number(req.params.empresaId),
      req.body || {}
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_ABERTURA_SALVAR', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function postarAbertura(req, res) {
  try {
    const data = await governancaService.postarAbertura(
      userId(req),
      Number(req.params.empresaId),
      Number(req.params.implantacaoId)
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_ABERTURA_POSTAR', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function listarTitulos(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await subledgerService.listarTitulos(empresaId, req.query);
    return res.json({ titulos: data });
  } catch (err) {
    logger.error('CTB_TITULOS', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function agingTitulos(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await subledgerService.aging(empresaId, req.query);
    return res.json(data);
  } catch (err) {
    logger.error('CTB_TITULOS_AGING', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function sugerirTituloOfx(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await subledgerService.sugerirMatchOfx(
      empresaId,
      req.body?.movimento || req.body || {}
    );
    return res.json(data);
  } catch (err) {
    logger.error('CTB_TITULOS_MATCH', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function baixarTitulo(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await subledgerService.aplicarBaixa(
      empresaId,
      Number(req.params.tituloId),
      req.body || {}
    );
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_TITULOS_BAIXA', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function executarCmv(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const payload = { ...(req.body || {}), empresaId, userId: userId(req) };
    const data = Array.isArray(payload.itens)
      ? await estoqueService.executar(payload)
      : await estoqueService.executarCompetencia(payload);
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CMV', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function salvarConversaoEstoque(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await estoqueService.salvarConversao({
      ...(req.body || {}),
      empresaId,
      userId: userId(req),
    });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_ESTOQUE_CONVERSAO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function diagnosticoFechamento(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const { ano, mes } = parseAnoMes(req);
    const competencia = `${ano}${String(mes).padStart(2, '0')}`;
    const data = await ciclos.diagnosticoMensalService.diagnosticarEPersistir(
      empresaId,
      competencia
    );
    return res.json(data);
  } catch (err) {
    logger.error('CTB_GATES', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function depreciarCompetencia(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const { ano, mes } = parseAnoMes(req);
    const data = await ciclos.depreciacaoService.calcularCompetencia({
      ...(req.body || {}),
      empresaId,
      userId: userId(req),
      competencia: `${ano}${String(mes).padStart(2, '0')}`,
    });
    return res.json({ depreciacoes: data });
  } catch (err) {
    logger.error('CTB_DEPRECIACAO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function listarImobilizado(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await ciclos.depreciacaoService.listarBens(empresaId);
    return res.json({ bens: data });
  } catch (err) {
    logger.error('CTB_IMOBILIZADO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function cadastrarImobilizado(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await ciclos.depreciacaoService.cadastrarBem(
      empresaId,
      userId(req),
      req.body || {}
    );
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_IMOBILIZADO_CADASTRO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function encerrarAno(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await ciclos.encerramentoAnualService.encerrar({
      ...(req.body || {}),
      empresaId,
      userId: userId(req),
      ano: Number(req.body?.ano || req.query.ano),
    });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_ENCERRAMENTO_ANUAL', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function reverterEncerramentoAno(req, res) {
  try {
    const empresaId = Number(req.params.empresaId);
    if (!await assertEmpresa(userId(req), empresaId)) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const data = await ciclos.encerramentoAnualService.reverter({
      ...(req.body || {}),
      empresaId,
      userId: userId(req),
      ano: Number(req.body?.ano || req.query.ano),
    });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_ENCERRAMENTO_REVERTER', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function diagnosticoCalibracao(req, res) {
  try {
    const data = await calibracaoService.diagnosticar(
      userId(req),
      Number(req.params.empresaId),
      { ano: req.query.ano }
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CALIBRACAO_DIAG', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function simularCalibracao(req, res) {
  try {
    const data = await calibracaoService.simularCompetencia(
      userId(req),
      Number(req.params.empresaId),
      req.body?.competencia
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CALIBRACAO_SOMBRA', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function balancete(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await relatorioService.balancete(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ linhas: data });
  } catch (err) {
    logger.error('CTB_BALANCETE', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function balanceteCliente(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await relatorioService.balanceteCliente(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ linhas: data });
  } catch (err) {
    logger.error('CTB_BALANCETE_CLIENTE', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function balanceteSped(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await relatorioService.balanceteSped(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ linhas: data });
  } catch (err) {
    logger.error('CTB_BALANCETE_SPED', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function resumoDespesas(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await relatorioService.resumoDespesasCliente(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json({ despesas: data });
  } catch (err) {
    logger.error('CTB_RESUMO_DESP', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function dre(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await relatorioDominio.dreHierarquica(uid, empresaId, periodoRelatorioReq(req));
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_DRE', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function balanceteDominio(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await relatorioDominio.balanceteHierarquico(uid, empresaId, periodoRelatorioReq(req));
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_BAL_DOM', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function balancoPatrimonial(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const data = await relatorioDominio.balancoPatrimonial(uid, empresaId, periodoRelatorioReq(req));
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_BALANCO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function razao(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const conta = req.query.conta || null;
    const data = await relatorioDominio.razaoGeral(uid, empresaId, periodoRelatorioReq(req), { contaCodigo: conta });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_RAZAO', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

function opcoesRelatorioDocumento(req) {
  const periodo = parsePeriodoQuery(req);
  return {
    ano: periodo.ano,
    anoInicio: periodo.anoInicio,
    anoFim: periodo.anoFim,
    mes: req.query.mes ?? periodo.mesIni,
    mesFim: periodo.mesFim,
    conta: req.query.conta,
    modelo: req.query.modelo,
    formato: req.query.formato,
  };
}

async function relatorioPdf(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const tipo = req.params.tipo;
    const result = await relatorioPdfService.gerarPdf(
      uid,
      empresaId,
      tipo,
      opcoesRelatorioDocumento(req),
    );
    if (!result) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${result.nome}"`);
    return res.send(result.buffer);
  } catch (err) {
    logger.error('CTB_REL_PDF', err.message, req);
    return res.status(err.status || 400).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  }
}

async function relatorioHtml(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const tipo = req.params.tipo;
    const result = await relatorioPdfService.gerarHtml(
      uid,
      empresaId,
      tipo,
      opcoesRelatorioDocumento(req),
    );
    if (!result) return res.status(404).json({ error: 'Empresa não encontrada.' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.json({
      html: result.html,
      nome: result.nome,
      tipo: result.tipo,
      modelo: result.modelo,
      periodo: result.periodo,
      documentoCompleto: result.documentoCompleto,
      layout: result.landscape ? 'landscape' : 'portrait',
    });
  } catch (err) {
    logger.error('CTB_REL_HTML', err.message, req);
    return res.status(err.status || 400).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  }
}

async function statusIntegracao(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.statusIntegracao(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_STATUS_INT', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function importarFaturamento(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarFaturamento(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_FAT', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function importarEntradas(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarEntradas(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_ENTRADAS', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function importarNotasPorFonte(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarNotasPorFonte(
      uid,
      empresaId,
      ano,
      mes,
      req.params.sentido,
      req.params.fonte
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_NOTAS_FONTE', err.message, req);
    return res.status(err.status || 400).json({ error: err.message });
  }
}

async function importarAuditoriaDocumental(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarAuditoriaPeriodo(
      uid,
      empresaId,
      ano,
      mes,
      req.params.fonte
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_AUD_DOC', err.message, req);
    return res.status(err.status || 400).json({ error: err.message });
  }
}

async function executarFluxoDocumental(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.executarFluxoDocumental(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_FLUXO_DOCUMENTAL', err.message, req);
    return res.status(err.status || 400).json({ error: err.message });
  }
}

async function importarDasEstimado(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarDasEstimado(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_DAS_EST', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function importarProlaboreEstimado(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarProlaboreEstimado(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_PL_EST', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function importarProlaboreConfigurado(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarProlaboreConfigurado(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_PL_CONFIG', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function importarFiscal(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarFiscal(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_FISCAL', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function importarProlabore(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.importarProlabore(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_INT_PL', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

async function cadastrarDespesaFixa(req, res) {
  try {
    const data = await integracaoService.cadastrarDespesaFixa(
      userId(req), Number(req.params.empresaId), req.body || {}
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.status(201).json(data);
  } catch (err) {
    logger.error('CTB_DESP_FIXA_CAD', err.message, req);
    return res.status(err.status || 400).json({ error: erroPublico(err) });
  }
}

async function provisionarDespesaFixa(req, res) {
  try {
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.provisionarDespesaFixa(
      userId(req), Number(req.params.empresaId), ano, mes, String(req.params.chave || '')
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_DESP_FIXA_LANC', err.message, req);
    return res.status(err.status || 400).json({ error: erroPublico(err) });
  }
}

async function executarFluxoCompleto(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await integracaoService.executarFluxoCompleto(uid, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_FLUXO', err.message, req);
    return res.status(400).json({ error: err.message });
  }
}

/**
 * Mesmo fluxo, transmitido passo a passo em NDJSON para a barra de progresso.
 * A rota síncrona continua existindo — esta só acrescenta o acompanhamento.
 */
async function executarFluxoCompletoStream(req, res) {
  const uid = userId(req);
  const empresaId = Number(req.params.empresaId);
  const { ano, mes } = parseAnoMes(req);

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no'); // nginx não pode bufferizar
  const escrever = (evento) => res.write(`${JSON.stringify(evento)}\n`);

  try {
    escrever({ tipo: 'inicio', passos: integracaoService.PASSOS_FLUXO });
    const data = await integracaoService.executarFluxoCompleto(uid, empresaId, ano, mes, {
      onPasso: (evento) => escrever({ tipo: 'passo', ...evento }),
    });
    if (!data) escrever({ tipo: 'erro', error: 'Empresa não encontrada.' });
    else escrever({ tipo: 'fim', resultado: data });
  } catch (err) {
    logger.error('CTB_FLUXO_STREAM', err.message, req);
    // Cabeçalho já foi enviado: o erro viaja no corpo, não no status.
    escrever({ tipo: 'erro', error: err.message });
  }
  return res.end();
}

async function conciliar(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const { ano, mes } = parseAnoMes(req);
    const data = await conciliacaoService.conciliarAutomatico(uid, empresaId, { ano, mes });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_CONCILIAR', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function limparDados(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const reinicializarPlano = req.body?.reinicializarPlano === true || req.query?.reinicializarPlano === '1';
    const escopo = req.body?.escopo || req.query?.escopo || 'todos';
    const ano = Number(req.body?.ano || req.query?.ano);
    const mes = Number(req.body?.mes || req.query?.mes);
    const data = await resetService.limparDadosContabeis(uid, empresaId, {
      escopo, ano, mes, reinicializarPlano,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_RESET', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

async function limparExtratoOfx(req, res) {
  try {
    const uid = userId(req);
    const empresaId = Number(req.params.empresaId);
    const escopo = req.body?.escopo || req.query?.escopo || 'ano';
    const ano = Number(req.body?.ano || req.query?.ano);
    const mes = Number(req.body?.mes || req.query?.mes);
    const data = await extratoService.limparExtratoOfx(uid, empresaId, { escopo, ano, mes });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('CTB_LIMPAR_OFX', err.message, req);
    return res.status(500).json({ error: err.message });
  }
}

module.exports = {
  carteiraAno,
  pipeline,
  listarPlano,
  criarContaPlano,
  atualizarContaPlano,
  sugerirCodigoPlano,
  criarSubcontaPlano,
  renomearContaPlano,
  inativarContaPlano,
  usoContaPlano,
  inicializarPlano,
  listarContasBanco,
  criarContaBanco,
  listarLancamentos,
  detalharOrigemLancamento,
  criarLancamento,
  atualizarLancamento,
  estornarLancamento,
  pagarLancamento,
  pagarLancamentosDoPeriodo,
  importarExtrato,
  resumoExtrato,
  listarExtrato,
  classificarExtrato,
  listarSugestoesExtrato,
  confirmarSugestao,
  confirmarTodasSugestoes,
  aplicarContaExtratoSelecionados,
  confirmarExtratoSelecionados,
  definirValuationExtratoSelecionados,
  processarExtratoPendentes,
  iniciarClassificacaoExtrato,
  progressoClassificacaoExtrato,
  pararClassificacaoExtrato,
  gerarLancamentosExtrato,
  limparExtratoOfx,
  limparDados,
  fecharPeriodo,
  reabrirPeriodo,
  diagnosticoFechamento,
  obterPerfilContabil,
  salvarPerfilContabil,
  statusAbertura,
  salvarAbertura,
  postarAbertura,
  listarTitulos,
  agingTitulos,
  sugerirTituloOfx,
  baixarTitulo,
  executarCmv,
  salvarConversaoEstoque,
  listarImobilizado,
  cadastrarImobilizado,
  depreciarCompetencia,
  encerrarAno,
  reverterEncerramentoAno,
  diagnosticoCalibracao,
  simularCalibracao,
  balancete,
  balanceteCliente,
  balanceteSped,
  resumoDespesas,
  dre,
  balanceteDominio,
  balancoPatrimonial,
  razao,
  relatorioPdf,
  relatorioHtml,
  statusIntegracao,
  importarFaturamento,
  importarEntradas,
  importarNotasPorFonte,
  importarAuditoriaDocumental,
  executarFluxoDocumental,
  importarDasEstimado,
  importarProlaboreEstimado,
  importarProlaboreConfigurado,
  importarFiscal,
  importarProlabore,
  cadastrarDespesaFixa,
  provisionarDespesaFixa,
  executarFluxoCompleto,
  executarFluxoCompletoStream,
  conciliar,
};
