/**
 * Despacha simulação v2 — motor por fatos (não por cascata de Casos).
 * Casos 1–4 permanecem só como rótulo derivado (`caso`) para checklist/logs.
 */
'use strict';

const { montarSimulacaoMotor } = require('./simulacao-motor-v2');

function montarSimulacaoV2(p = {}) {
  return montarSimulacaoMotor(p);
}

module.exports = { montarSimulacaoV2 };
