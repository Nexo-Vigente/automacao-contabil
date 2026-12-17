'use strict';

const { criarSeletorLiberacao } = require('../liberacao/seletor-liberacao');
const { criarTelemetriaLiberacao } = require('../liberacao/telemetria');

const seletor = criarSeletorLiberacao();
const telemetria = criarTelemetriaLiberacao();
const configurados = new Set();

function v2Habilitado() {
  return String(process.env.IMPORTADOR_FISCAL_V2_ENABLED || 'true').toLowerCase() !== 'false';
}

function habilitarEscopoAutorizado(tenantId, origem) {
  const chave = `${tenantId}\u0000${origem}`;
  if (!v2Habilitado() || configurados.has(chave)) return;
  seletor.habilitar({
    tenantId, origem, autorizadoPor: 'operador',
    motivo: 'ativacao_importador_fiscal_v2_2026_10_05',
  });
  configurados.add(chave);
}

module.exports = { seletor, telemetria, habilitarEscopoAutorizado, v2Habilitado };
