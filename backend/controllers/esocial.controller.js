/**
 * Controller e-Social — sócios e pró-labore mensal.
 */
const esocialService = require('../modulos/esocial/esocial.service');
const esocialPipeline = require('../modulos/esocial/esocial-pipeline.service');
const esocialHistoricoFolha = require('../modulos/esocial/esocial-historico-folha.service');
const esocialAvisos = require('../modulos/esocial/esocial-avisos.service');
const esocialS1000Periodo = require('../modulos/esocial/esocial-s1000-periodo.service');
const esocialDctfweb = require('../modulos/esocial/esocial-dctfweb.service');
const esocialEmpregador = require('../modulos/esocial/esocial-empregador.service');
const esocialSemMovimento = require('../modulos/esocial/esocial-sem-movimento.service');
const empresasService = require('../services/empresas.service');
const logger = require('../utils/logger');

function parseAnoMes(req) {
  const ano = parseInt(req.query.ano || req.body?.ano, 10);
  const mes = parseInt(req.query.mes || req.body?.mes, 10);
  return { ano, mes };
}

async function listarSocios(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const { busca, soAtivos, competencia } = req.query;
    const data = await esocialService.listarSociosCarteira(userId, {
      busca,
      soAtivos: soAtivos === '1' || soAtivos === 'true',
      competencia,
      ambienteDemo: req.tenant?.ambiente_tipo === 'demo',
    });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_LISTAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar sócios.' });
  }
}

async function buscarSocio(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const socio = await esocialService.buscarSocio(id, userId, {
      ambienteDemo: req.tenant?.ambiente_tipo === 'demo',
    });
    if (!socio) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(socio);
  } catch (err) {
    logger.error('ESOCIAL_BUSCAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao buscar sócio.' });
  }
}

async function atualizarSocio(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const socio = await esocialService.atualizarSocio(id, userId, req.body || {});
    if (!socio) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(socio);
  } catch (err) {
    logger.error('ESOCIAL_ATUALIZAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao salvar sócio.' });
  }
}

async function getProlabore(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  const { competencia } = req.query;
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const data = await esocialService.getProlaboreMes(id, userId, competencia);
    if (!data) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PROLABORE_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar pró-labore.' });
  }
}

async function calcularProlabore(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  const { competencia, valor } = req.body || {};
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const data = await esocialService.calcularProlaboreMes(id, userId, competencia, valor);
    if (!data) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PROLABORE_CALC', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao calcular.' });
  }
}

async function avancarProlabore(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const data = await esocialService.avancarEtapaProlabore(id, userId, req.body?.competencia, req.body || {});
    if (!data) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PROLABORE_AVANCAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao avançar etapa.' });
  }
}

async function getPipeline(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  const { competencia, modoOperacao } = req.query;
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const data = await esocialPipeline.obterPipeline(id, userId, competencia, { modoOperacao });
    if (!data) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PIPELINE_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar pipeline.' });
  }
}

async function executarPipeline(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  const { passoId, competencia, modoOperacao, acao, dataPagamento, valor, confirmar, transDctfWeb } = req.body || {};
  if (!passoId) return res.status(400).json({ error: 'Informe passoId.' });
  if (!confirmar) {
    return res.status(400).json({
      error: 'Confirmação obrigatória. Envie confirmar: true para executar este passo.',
    });
  }
  try {
    const data = await esocialPipeline.executarPasso(id, userId, {
      passoId,
      competencia,
      modoOperacao: modoOperacao || 'sandbox',
      acao,
      dataPagamento,
      valor,
      transDctfWeb,
    });
    if (!data) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PIPELINE_EXEC', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao executar passo.' });
  }
}

function getConfig(_req, res) {
  const { resolveModoOperacao } = require('../modulos/esocial/esocial-transmissao.service');
  return res.json({
    // Definido pelo Ambiente do escritório (Configuração do escritório).
    modoOperacaoPadrao: resolveModoOperacao(),
    modoDefinidoPeloEscritorio: true,
    modosDisponiveis: [
      {
        id: 'sandbox',
        label: 'Sandbox',
        descricao: 'Simulação local — nenhum XML vai à Receita. Recibos MOCK são fictícios.',
      },
      {
        id: 'producao',
        label: 'Produção',
        descricao: 'Envio real à Receita Federal (Produção Restrita). Exige certificado A1.',
      },
    ],
    transDctfWebPadrao: true,
  });
}

async function listarProlaboreHistoricoEmpresa(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano } = req.query;
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'ID da empresa inválido.' });
  try {
    const data = await esocialService.listarProlaboreHistoricoEmpresa(
      userId,
      empresaId,
      ano || new Date().getFullYear()
    );
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PROLABORE_HISTORICO', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar histórico.' });
  }
}

async function resetPipelineCompetencia(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  const { competencia, incluirCadastro, confirmar, modoOperacao } = req.body || {};
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  if (!confirmar) {
    return res.status(400).json({ error: 'Confirmação obrigatória (confirmar: true).' });
  }
  try {
    const data = await esocialPipeline.resetCompetenciaEnvio(id, userId, competencia, {
      incluirCadastro: !!incluirCadastro,
      modoOperacao: modoOperacao || 'sandbox',
    });
    if (!data) return res.status(404).json({ error: 'Sócio não encontrado.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_PIPELINE_RESET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao resetar.' });
  }
}

async function listarAuditoriaPipeline(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const id = parseInt(req.params.id, 10);
  const { passoId, limit } = req.query;
  if (Number.isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const socio = await esocialService.buscarSocio(id, userId);
    if (!socio) return res.status(404).json({ error: 'Sócio não encontrado.' });
    const linhas = await esocialPipeline.listarAuditoria(id, {
      passoId: passoId || undefined,
      limit: limit ? Math.min(Number(limit), 500) : 100,
    });
    return res.json({ socioId: id, total: linhas.length, linhas });
  } catch (err) {
    logger.error('ESOCIAL_AUDITORIA_LIST', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao listar auditoria.' });
  }
}

async function getAuditoriaDetalhe(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const socioId = parseInt(req.params.id, 10);
  const logId = parseInt(req.params.logId, 10);
  if (Number.isNaN(socioId) || Number.isNaN(logId)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const row = await esocialPipeline.buscarAuditoriaDetalhe(logId, socioId, userId);
    if (!row) return res.status(404).json({ error: 'Registro de auditoria não encontrado.' });
    return res.json(row);
  } catch (err) {
    logger.error('ESOCIAL_AUDITORIA_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao buscar auditoria.' });
  }
}

// ─── DCTFWeb da folha (previdenciária) — pós S-1299 ──────────────────────────
async function dctfFolhaStatus(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = parseAnoMes(req);
  if (Number.isNaN(empresaId) || !ano || !mes) return res.status(400).json({ error: 'Informe empresaId, ano e mes.' });
  try {
    const data = await esocialDctfweb.statusDctfFolha(userId, empresaId, ano, mes);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_DCTF_STATUS', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

async function dctfFolhaTransmitir(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = parseAnoMes(req);
  if (Number.isNaN(empresaId) || !ano || !mes) return res.status(400).json({ error: 'Informe empresaId, ano e mes.' });
  try {
    const data = await esocialDctfweb.transmitirDctfFolha(userId, empresaId, ano, mes);
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_DCTF_TRANSMITIR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

async function dctfFolhaGerarGuia(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = parseAnoMes(req);
  if (Number.isNaN(empresaId) || !ano || !mes) return res.status(400).json({ error: 'Informe empresaId, ano e mes.' });
  try {
    const data = await esocialDctfweb.gerarGuiaDctfFolha(userId, empresaId, ano, mes);
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_DCTF_GUIA', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

async function dctfFolhaDownload(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  const { ano, mes } = parseAnoMes(req);
  const tipo = req.query.tipo === 'guia' ? 'guia' : 'recibo';
  if (Number.isNaN(empresaId) || !ano || !mes) return res.status(400).json({ error: 'Informe empresaId, ano e mes.' });
  try {
    const caminho = await esocialDctfweb.caminhoPdf(userId, empresaId, ano, mes, tipo);
    if (!caminho) return res.status(404).json({ error: `PDF (${tipo}) indisponível.` });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="dctfweb-folha-${tipo}-${ano}${String(mes).padStart(2,'0')}.pdf"`);
    return require('fs').createReadStream(caminho).pipe(res);
  } catch (err) {
    logger.error('ESOCIAL_DCTF_DOWNLOAD', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

// ─── Config FPAS/Terceiros da empresa (sugestão por CNAE + confirmação) ──────
async function getEmpregadorConfig(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const cfg = await esocialEmpregador.enrichConfigFromEmpresa(empresaId, empresa.regime_tributario);
    return res.json(cfg);
  } catch (err) {
    logger.error('ESOCIAL_EMPREGADOR_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

async function salvarEmpregadorConfig(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  const {
    fpas, codTercs, classTrib, iniValid, cnaePrep, indCoop, indConstr, indDesFolha, indPorte, fap,
  } = req.body || {};
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const cfg = await esocialEmpregador.salvarConfigEmpregador(empresaId, {
      fpas, codTercs, classTrib, iniValid, cnaePrep, indCoop, indConstr, indDesFolha, indPorte, fap,
    });
    return res.json(cfg);
  } catch (err) {
    logger.error('ESOCIAL_EMPREGADOR_SAVE', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

function lerEmpresaId(req, res) {
  const userId = req.user?.id;
  if (!userId) { res.status(401).json({ error: 'Não autenticado.' }); return null; }
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) { res.status(400).json({ error: 'empresaId inválido.' }); return null; }
  return { userId, empresaId };
}

/** Status do cadastro do empregador e do fechamento do mês no eSocial. */
async function getCadastroEmpresa(req, res) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  try {
    const data = await esocialPipeline.obterCadastroEmpresa(ids.empresaId, ids.userId, req.query.competencia, {
      modoOperacao: req.query.modoOperacao || 'sandbox',
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_EMPRESA_CADASTRO_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar o cadastro da empresa.' });
  }
}

async function executarCadastroEmpresa(req, res, acao) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  const { competencia, modoOperacao, confirmar, transDctfWeb, semVerificacao, passoId } = req.body || {};
  if (!confirmar) return res.status(400).json({ error: 'Confirmação obrigatória (confirmar: true).' });
  const opts = {
    competencia, modoOperacao: modoOperacao || 'sandbox', transDctfWeb, semVerificacao: semVerificacao === true,
    passoId: typeof passoId === 'string' && passoId ? passoId : undefined,
  };
  try {
    const fn = {
      verificar: esocialPipeline.verificarEmpresaNoEsocial,
      enviar: esocialPipeline.enviarCadastroEmpresa,
      fechar: esocialPipeline.fecharCompetenciaEmpresa,
    }[acao];
    const data = await fn(ids.empresaId, ids.userId, opts);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error(`ESOCIAL_EMPRESA_${acao.toUpperCase()}`, err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro no eSocial da empresa.' });
  }
}

/** Histórico de folha baixado do eSocial. */
async function getHistoricoFolha(req, res) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  try {
    const data = await esocialHistoricoFolha.obterHistorico(ids.empresaId, ids.userId, {
      competenciaIni: req.query.ini, competenciaFim: req.query.fim,
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_HISTORICO_FOLHA_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao carregar o histórico de folha.' });
  }
}

async function consultarHistoricoFolha(req, res) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  const { competenciaIni, competenciaFim, modoOperacao, confirmar } = req.body || {};
  if (!confirmar) return res.status(400).json({ error: 'Confirmação obrigatória (confirmar: true).' });
  try {
    const data = await esocialHistoricoFolha.iniciarConsulta(ids.empresaId, ids.userId, {
      competenciaIni, competenciaFim, modoOperacao: modoOperacao || 'sandbox',
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_HISTORICO_FOLHA_CONSULTAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar o histórico de folha.' });
  }
}

async function getEventoCadastroEmpresa(req, res) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  try {
    const data = await esocialPipeline.previaEventoEmpresa(ids.empresaId, ids.userId, String(req.params.passoId || ''), {
      competencia: req.query.competencia,
      modoOperacao: req.query.modoOperacao || 'sandbox',
    });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_EMPRESA_EVENTO_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao abrir o evento.' });
  }
}

async function enviarS1000NovoPeriodo(req, res) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  const { iniValid, classTrib, confirmar } = req.body || {};
  try {
    const data = await esocialS1000Periodo.enviarNovoPeriodo(ids.empresaId, ids.userId, { iniValid, classTrib, confirmar });
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_S1000_PERIODO', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao enviar o novo período do S-1000.' });
  }
}

async function getAvisosEmpresa(req, res) {
  const ids = lerEmpresaId(req, res);
  if (!ids) return undefined;
  try {
    const data = await esocialAvisos.listarAvisos(ids.empresaId, ids.userId);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_AVISOS_GET', err.message, req);
    return res.status(err.status || 500).json({ error: 'Erro ao carregar os avisos do eSocial.' });
  }
}

const verificarCadastroEmpresa = (req, res) => executarCadastroEmpresa(req, res, 'verificar');
const enviarCadastroEmpresa = (req, res) => executarCadastroEmpresa(req, res, 'enviar');
const fecharCompetenciaEmpresa = (req, res) => executarCadastroEmpresa(req, res, 'fechar');

async function getSemMovimento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const data = await esocialSemMovimento.obterPrevia(empresaId, userId, req.query.competencia);
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_SEM_MOVIMENTO_GET', err.message, req);
    return res.status(err.status || 500).json({ error: err.message, bloqueios: err.bloqueios });
  }
}

async function simularSemMovimento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  if (!req.body?.confirmar) return res.status(400).json({ error: 'Confirmação obrigatória (confirmar: true).' });
  try {
    const data = await esocialSemMovimento.simular(empresaId, userId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_SEM_MOVIMENTO_SIMULAR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message, bloqueios: err.bloqueios });
  }
}

async function transmitirSemMovimento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  if (!req.body?.confirmar) return res.status(400).json({ error: 'Confirmação obrigatória (confirmar: true).' });
  if (req.body?.modoOperacao !== 'producao') {
    return res.status(400).json({ error: 'O Ambiente do escritório está em Simulado. Para transmitir de verdade, mude para Produção em Configuração do escritório.' });
  }
  try {
    const data = await esocialSemMovimento.transmitir(empresaId, userId, req.body || {});
    if (!data) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(data);
  } catch (err) {
    logger.error('ESOCIAL_SEM_MOVIMENTO_TRANSMITIR', err.message, req);
    return res.status(err.status || 500).json({ error: err.message, bloqueios: err.bloqueios });
  }
}

async function downloadReciboSemMovimento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const reciboOriginal = await esocialSemMovimento.obterReciboOriginal(
      empresaId,
      userId,
      req.query.competencia,
    );
    if (!reciboOriginal) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const numero = String(reciboOriginal.recibo).replace(/\D/g, '');
    const xml = Buffer.from(reciboOriginal.xml, 'utf8');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="eSocial_RetornoOficial_S1299_${numero}.xml"`,
    );
    res.setHeader('Content-Length', xml.length);
    return res.end(xml);
  } catch (err) {
    logger.error('ESOCIAL_SEM_MOVIMENTO_RECIBO', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

async function downloadComprovanteSemMovimento(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const dados = await esocialSemMovimento.obterDadosComprovante(
      empresaId,
      userId,
      req.query.competencia,
    );
    if (!dados) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const { gerarComprovantePdf } = require('../modulos/esocial/esocial-comprovante-pdf.service');
    const pdf = await gerarComprovantePdf(dados);
    const numero = String(dados.evento.nr_recibo).replace(/\D/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Comprovante_Nexo_S1299_${numero}.pdf"`,
    );
    res.setHeader('Content-Length', pdf.length);
    return res.end(pdf);
  } catch (err) {
    logger.error('ESOCIAL_SEM_MOVIMENTO_COMPROVANTE', err.message, req);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

module.exports = {
  getConfig,
  getCadastroEmpresa,
  getEventoCadastroEmpresa,
  verificarCadastroEmpresa,
  getAvisosEmpresa,
  enviarS1000NovoPeriodo,
  getHistoricoFolha,
  consultarHistoricoFolha,
  enviarCadastroEmpresa,
  fecharCompetenciaEmpresa,
  getEmpregadorConfig,
  salvarEmpregadorConfig,
  dctfFolhaStatus,
  dctfFolhaTransmitir,
  dctfFolhaGerarGuia,
  dctfFolhaDownload,
  listarSocios,
  buscarSocio,
  atualizarSocio,
  getProlabore,
  calcularProlabore,
  avancarProlabore,
  getPipeline,
  executarPipeline,
  resetPipelineCompetencia,
  listarProlaboreHistoricoEmpresa,
  listarAuditoriaPipeline,
  getAuditoriaDetalhe,
  getSemMovimento,
  simularSemMovimento,
  transmitirSemMovimento,
  downloadReciboSemMovimento,
  downloadComprovanteSemMovimento,
};
