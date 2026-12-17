/**
 * API pública — análise e aprovação de idAtividade PGDAS por competência.
 */
const pgdasPerfilService = require('./pgdas-perfil.service');
const pgdasAgent = require('./pgdas-atividade-agent.service');
const logger = require('../../utils/logger');

async function analisarAtividadeCompetencia(empresaId, userId, periodoApuracao) {
  const periodo = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (periodo.length !== 6) throw new Error('Informe periodoApuracao no formato AAAAMM.');

  return pgdasAgent.executarAgente(empresaId, userId, periodo);
}

async function aprovarAtividadeCompetencia(empresaId, userId, { periodoApuracao, sugestao }) {
  const periodo = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (periodo.length !== 6) throw new Error('Informe periodoApuracao no formato AAAAMM.');
  if (!sugestao?.idAtividadePadrao && !sugestao?.id_atividade_padrao) {
    throw new Error('Sugestão de atividade inválida.');
  }

  const contexto = await pgdasPerfilService.montarContextoConsultor(empresaId, userId);
  if (!contexto) throw new Error('Empresa não encontrada.');

  const notas = await pgdasPerfilService.listarNotasCompetencia(empresaId, periodo, {
    ...contexto.empresa,
    cnaes: contexto.cnaes,
  });

  const { bloqueado, bloqueios } = pgdasAgent.avaliarBloqueioAprovacao(sugestao, notas);
  if (bloqueado) {
    logger.warn('PGDAS_APROVAR_BLOQUEADO', bloqueios.join(' | '));
    throw new Error(`Aprovação bloqueada: ${bloqueios[0]}`);
  }

  const perfil = await pgdasPerfilService.aprovarAtividadeCompetencia(empresaId, userId, periodo, sugestao);
  return { perfil, periodoApuracao: periodo };
}

module.exports = {
  analisarAtividadeCompetencia,
  aprovarAtividadeCompetencia,
};
