'use strict';

const { criarPlanoStaging } = require('./plano-staging');

function exigirRepositorio(repositorio, metodo) {
  if (!repositorio || typeof repositorio[metodo] !== 'function') throw new Error(`IMPORTADOR_V2_REPOSITORIO_SEM_${metodo.toUpperCase()}`);
}

async function prepararStaging(manifesto, { repositorio, chaveExecucao, agora = () => new Date() } = {}) {
  exigirRepositorio(repositorio, 'registrar');
  return repositorio.registrar(criarPlanoStaging(manifesto, { chaveExecucao, agora }));
}

async function promoverStaging(stagingId, { repositorio, agora = () => new Date() } = {}) {
  exigirRepositorio(repositorio, 'promover');
  return repositorio.promover(stagingId, { agora });
}

async function reverterStaging(stagingId, { repositorio, agora = () => new Date() } = {}) {
  exigirRepositorio(repositorio, 'reverter');
  return repositorio.reverter(stagingId, { agora });
}

module.exports = { prepararStaging, promoverStaging, reverterStaging };
