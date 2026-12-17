/**
 * Integração com o Cofre SIEG.
 *
 * A api_key NUNCA volta ao front: `getStatus` devolve só máscara + 4 últimos.
 */
const siegConfig = require('../modulos/sieg/sieg-config.service');
const siegImport = require('../modulos/sieg/sieg-import.service');
const siegAuth = require('../modulos/sieg/sieg-auth.service');
const siegLote = require('../modulos/sieg/sieg-lote.service');

function erro(res, err, padrao) {
  return res.status(err.status || 500).json({ error: err.message || padrao });
}

async function status(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const st = await siegConfig.getStatus();
    return res.json({ ...st, plataformaConfigurada: siegAuth.configurado() });
  } catch (err) {
    return erro(res, err, 'Erro ao consultar a integração SIEG.');
  }
}

async function salvar(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const { apiKey, nivelAcesso, expiraEm } = req.body || {};
    const st = await siegConfig.salvar({ apiKey, nivelAcesso, expiraEm });
    return res.json(st);
  } catch (err) {
    return erro(res, err, 'Erro ao salvar a chave da SIEG.');
  }
}

async function remover(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    return res.json(await siegConfig.remover());
  } catch (err) {
    return erro(res, err, 'Erro ao remover a integração SIEG.');
  }
}

async function testarConexao(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    return res.json(await siegImport.testarConexao());
  } catch (err) {
    return erro(res, err, 'Erro ao testar a conexão com a SIEG.');
  }
}

function periodoDoBody(body) {
  const inicio = String(body?.inicio || '').slice(0, 10);
  const fim = String(body?.fim || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim)) {
    const e = new Error('Informe o período (início e fim) no formato AAAA-MM-DD.');
    e.status = 400;
    throw e;
  }
  return { inicio, fim };
}

async function preview(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const { inicio, fim } = periodoDoBody(req.body);
    const sentidos = Array.isArray(req.body?.sentidos) && req.body.sentidos.length
      ? req.body.sentidos : undefined;
    return res.json(await siegImport.preview(userId, empresaId, { inicio, fim, sentidos }));
  } catch (err) {
    return erro(res, err, 'Erro ao consultar o Cofre SIEG.');
  }
}

async function importar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const { inicio, fim } = periodoDoBody(req.body);
    const tipos = Array.isArray(req.body?.tipos) && req.body.tipos.length
      ? req.body.tipos.map(Number).filter((n) => n >= 1 && n <= 5) : undefined;
    const sentidos = Array.isArray(req.body?.sentidos) && req.body.sentidos.length
      ? req.body.sentidos : undefined;
    const eventos = req.body?.eventos !== false;
    // Devolve o jobId na hora: a importação leva minutos (2 req/min) e o front
    // acompanha por /sieg-progresso — sem isso a requisição estouraria timeout
    // e o usuário ficaria sem saber o que está acontecendo.
    const job = siegImport.iniciarImportacao(userId, empresaId, { inicio, fim, tipos, sentidos, eventos });
    return res.json(job);
  } catch (err) {
    return erro(res, err, 'Erro ao importar do Cofre SIEG.');
  }
}

async function progresso(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    return res.json(siegImport.obterProgresso(req.params.jobId, {
      empresaId: req.params.empresaId,
      userId: req.user.id,
    }));
  } catch (err) {
    return erro(res, err, 'Erro ao consultar o progresso.');
  }
}

async function abortar(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    return res.json(siegImport.abortarJob(req.params.jobId, {
      empresaId: req.params.empresaId,
      userId: req.user.id,
    }));
  } catch (err) {
    return erro(res, err, 'Erro ao interromper a importação.');
  }
}

/** Trilha de auditoria SIEG por empresa (e opcionalmente por jobId). */
async function auditoria(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });
  try {
    const empresasService = require('../services/empresas.service');
    const siegAudit = require('../modulos/sieg/sieg-audit.service');
    // Mesma assinatura do assertEmpresa do import: (empresaId, userId).
    const emp = await empresasService.buscarPorId(empresaId, userId);
    if (!emp) return res.status(404).json({ error: 'Empresa não encontrada.' });
    const jobId = req.query.jobId ? String(req.query.jobId) : null;
    const limite = req.query.limite ? parseInt(req.query.limite, 10) : 200;
    const incluirPreview = req.query.preview === '1' || req.query.preview === 'true';
    return res.json(await siegAudit.listar(empresaId, { jobId, limite, incluirPreview }));
  } catch (err) {
    return erro(res, err, 'Erro ao consultar a auditoria SIEG.');
  }
}

// Lote SIEG no servidor.

function loteIdDe(req) {
  const id = Number(req.params.loteId);
  if (!Number.isInteger(id) || id <= 0) {
    const e = new Error('Lote inválido.');
    e.status = 400;
    throw e;
  }
  return id;
}

function detalheDe(req) {
  return String(req.query.detalhe || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).slice(0, 20);
}

function rotaLote(fn, padrao) {
  return async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
    try {
      return res.json(await fn(req));
    } catch (err) {
      return erro(res, err, padrao);
    }
  };
}

const loteAtual = rotaLote(
  async (req) => ({ lote: await siegLote.obterLoteAtual({ detalhe: detalheDe(req) }) }),
  'Erro ao consultar o lote SIEG.',
);
const loteHistorico = rotaLote(
  async (req) => ({ lotes: await siegLote.listarHistorico({ limite: req.query.limite }) }),
  'Erro ao listar os lotes SIEG.',
);
const loteObter = rotaLote(
  async (req) => ({ lote: await siegLote.obterLote(loteIdDe(req), { detalhe: detalheDe(req) }) }),
  'Erro ao consultar o lote SIEG.',
);
const loteIniciar = rotaLote(
  async (req) => ({
    lote: await siegLote.iniciarLote(req.user.id, {
      empresaIds: req.body?.empresaIds,
      pedido: req.body?.pedido,
    }),
  }),
  'Erro ao iniciar o lote SIEG.',
);
const loteParar = rotaLote(
  async (req) => ({ lote: await siegLote.pararLote(loteIdDe(req)) }),
  'Erro ao parar o lote SIEG.',
);
const loteCorrigir = rotaLote(
  async (req) => ({
    lote: await siegLote.corrigirEmpresa(req.user.id, loteIdDe(req), {
      empresaId: req.body?.empresaId,
      pedido: req.body?.pedido,
      linhasBase: req.body?.linhasBase,
    }),
  }),
  'Erro ao reimportar o que faltou.',
);
const loteExcluir = rotaLote(
  async (req) => siegLote.excluirDoHistorico(loteIdDe(req)),
  'Erro ao remover o lote do histórico.',
);

module.exports = {
  status, salvar, remover, testarConexao, preview, importar, progresso, abortar, auditoria,
  loteAtual, loteHistorico, loteObter, loteIniciar, loteParar, loteCorrigir, loteExcluir,
};
