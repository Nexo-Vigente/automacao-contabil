/**
 * Controller: sugestão e aprovação de atividade PGDAS por competência (IA + notas).
 */
const pgdasAtividadeIa = require('../modulos/serpro/pgdas-atividade-ia.service');
const logger = require('../utils/logger');

async function analisar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });

  const periodoApuracao = req.body?.periodoApuracao || req.query?.periodo;

  try {
    const resultado = await pgdasAtividadeIa.analisarAtividadeCompetencia(
      empresaId,
      userId,
      periodoApuracao
    );
    return res.json(resultado);
  } catch (err) {
    logger.error('PGDAS_ATIVIDADE_ANALISAR', err.message, req);
    const status = err.message?.includes('OPENAI') ? 503 : 400;
    return res.status(status).json({ error: err.message || 'Erro ao analisar atividade.' });
  }
}

async function aprovar(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });

  try {
    const resultado = await pgdasAtividadeIa.aprovarAtividadeCompetencia(empresaId, userId, {
      periodoApuracao: req.body?.periodoApuracao,
      sugestao: req.body?.sugestao,
    });
    return res.json(resultado);
  } catch (err) {
    logger.error('PGDAS_ATIVIDADE_APROVAR', err.message, req);
    return res.status(400).json({ error: err.message || 'Erro ao aprovar atividade.' });
  }
}

module.exports = {
  analisar,
  aprovar,
};
