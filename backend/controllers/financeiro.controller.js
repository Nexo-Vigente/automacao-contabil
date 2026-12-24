/**
 * Financeiro — receita recorrente do escritório (honorários do CPS por empresa).
 */
const financeiroService = require('../modulos/financeiro/financeiro.service');
const contasReceberService = require('../modulos/financeiro/contas-receber.service');
const contasPagarService = require('../modulos/financeiro/contas-pagar.service');
const logger = require('../utils/logger');

async function resumo(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const data = await financeiroService.resumoCarteira(userId, req.tenant);
    return res.json(data);
  } catch (err) {
    logger.error('FINANCEIRO_RESUMO', err.message, req);
    return res.status(500).json({ error: 'Erro ao carregar o financeiro.' });
  }
}

async function recebiveis(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const data = await contasReceberService.listar({
      inicio: req.query.inicio,
      fim: req.query.fim,
      tenant: req.tenant,
    });
    return res.json(data);
  } catch (err) {
    logger.error('FINANCEIRO_RECEBIVEIS', err.message, req);
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro ao carregar contas a receber.' });
  }
}

async function atualizarRecebivel(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const data = await contasReceberService.atualizarStatus(req.params.chave, { ...req.body, tenant: req.tenant });
    return res.json(data);
  } catch (err) {
    logger.error('FINANCEIRO_RECEBIVEL_STATUS', err.message, req);
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro ao atualizar o recebível.' });
  }
}

async function configurarCliente(req, res) {
  if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const data = await contasReceberService.salvarConfig(req.params.empresaId, req.body);
    return res.json(data);
  } catch (err) {
    logger.error('FINANCEIRO_CLIENTE_CONFIG', err.message, req);
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro ao configurar o cliente.' });
  }
}

/** Handler padrão do módulo: exige login, devolve erro de negócio (4xx) com a mensagem. */
function handler(tag, mensagemPadrao, fn) {
  return async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Não autenticado.' });
    try {
      return res.json(await fn(req));
    } catch (err) {
      logger.error(tag, err.message, req);
      return res.status(err.status || 500).json({ error: err.status ? err.message : mensagemPadrao });
    }
  };
}

// Contas a receber: título avulso e exclusão.
const criarRecebivel = handler('FINANCEIRO_RECEBIVEL_CRIAR', 'Erro ao lançar o recebível.',
  (req) => contasReceberService.criarTitulo(req.body));
const excluirRecebivel = handler('FINANCEIRO_RECEBIVEL_EXCLUIR', 'Erro ao excluir o recebível.',
  (req) => contasReceberService.excluirTitulo(req.params.chave));

// Contas a pagar.
const pagaveis = handler('FINANCEIRO_PAGAVEIS', 'Erro ao carregar contas a pagar.',
  (req) => contasPagarService.listar({ inicio: req.query.inicio, fim: req.query.fim }));
const criarDespesa = handler('FINANCEIRO_DESPESA_CRIAR', 'Erro ao cadastrar a conta.',
  (req) => contasPagarService.criar(req.body));
const atualizarDespesa = handler('FINANCEIRO_DESPESA_ATUALIZAR', 'Erro ao salvar a conta.',
  (req) => contasPagarService.atualizar(req.params.id, req.body));
const excluirDespesa = handler('FINANCEIRO_DESPESA_EXCLUIR', 'Erro ao excluir a conta.',
  (req) => contasPagarService.excluir(req.params.id));
const baixarLote = handler('FINANCEIRO_PAGAVEIS_LOTE', 'Erro ao baixar as contas.',
  (req) => contasPagarService.baixarLote(req.body));
const atualizarPagavel = handler('FINANCEIRO_PAGAVEL_STATUS', 'Erro ao atualizar a conta.',
  (req) => contasPagarService.atualizarStatus(req.params.chave, req.body));

module.exports = {
  resumo,
  recebiveis,
  atualizarRecebivel,
  configurarCliente,
  criarRecebivel,
  excluirRecebivel,
  pagaveis,
  criarDespesa,
  atualizarDespesa,
  excluirDespesa,
  atualizarPagavel,
  baixarLote,
};
