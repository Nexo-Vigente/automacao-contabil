/**
 * Controller: Perfil PGDAS por empresa (consultor IA).
 */
const pgdasPerfilService = require('../modulos/serpro/pgdas-perfil.service');
const pgdasPerfilIa = require('../modulos/serpro/pgdas-perfil-ia.service');
const logger = require('../utils/logger');

async function getPerfil(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });

  try {
    const perfil = await pgdasPerfilService.buscarPerfil(empresaId, userId);
    if (!perfil) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(perfil);
  } catch (err) {
    logger.error('PGDAS_PERFIL_GET', err.message, req);
    return res.status(500).json({ error: 'Erro ao buscar perfil PGDAS.' });
  }
}

async function gerarEstudo(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });

  try {
    const resultado = await pgdasPerfilIa.gerarEstudoConsultor(empresaId, userId);
    return res.json(resultado);
  } catch (err) {
    logger.error('PGDAS_PERFIL_ESTUDO', err.message, req);
    const status = err.message?.includes('OPENAI') ? 503 : 400;
    return res.status(status).json({ error: err.message || 'Erro ao gerar estudo PGDAS.' });
  }
}

async function refinarEstudo(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });

  try {
    const resultado = await pgdasPerfilIa.refinarEstudoConsultor(empresaId, userId, req.body?.observacao);
    return res.json(resultado);
  } catch (err) {
    logger.error('PGDAS_PERFIL_REFINO', err.message, req);
    const status = err.message?.includes('OPENAI') ? 503 : 400;
    return res.status(status).json({ error: err.message || 'Erro ao refinar estudo PGDAS.' });
  }
}

async function confirmarPerfil(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });

  const empresaId = parseInt(req.params.empresaId, 10);
  if (Number.isNaN(empresaId)) return res.status(400).json({ error: 'empresaId inválido.' });

  try {
    const perfil = await pgdasPerfilService.confirmarPerfil(empresaId, userId, {
      linhas: req.body?.linhas,
      resumo: req.body?.resumo,
    });
    if (!perfil) return res.status(404).json({ error: 'Empresa não encontrada.' });
    return res.json(perfil);
  } catch (err) {
    logger.error('PGDAS_PERFIL_CONFIRM', err.message, req);
    return res.status(400).json({ error: err.message || 'Erro ao salvar perfil PGDAS.' });
  }
}

module.exports = {
  getPerfil,
  gerarEstudo,
  refinarEstudo,
  confirmarPerfil,
};
