'use strict';

/** Última competência encerrada. Ex.: 23/11/2026 -> 202610. */
function ultimaCompetenciaEncerrada(agora = new Date()) {
  const d = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function limiteCompetenciaDemo(req, agora = new Date()) {
  return req?.tenant?.ambiente_tipo === 'demo' ? ultimaCompetenciaEncerrada(agora) : null;
}

function competenciaAteLimite(valor, limite) {
  const comp = String(valor || '').replace(/\D/g, '').slice(0, 6);
  return /^\d{6}$/.test(comp) && (!limite || comp <= limite);
}

module.exports = { ultimaCompetenciaEncerrada, limiteCompetenciaDemo, competenciaAteLimite };
