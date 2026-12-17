/**
 * Agente HTTPS mTLS para WebServices e-Social (certificado A1 da empresa).
 */
const { createMtlsAgentFromPfx } = require('../../utils/mtlsAgentFromPfx');

function createEsocialAgent(pfxBuffer, senha) {
  return createMtlsAgentFromPfx(pfxBuffer, senha);
}

module.exports = { createEsocialAgent };
