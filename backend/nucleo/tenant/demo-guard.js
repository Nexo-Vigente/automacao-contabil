/**
 * Última barreira de rede do laboratório de demonstração.
 *
 * O tenant demo roda os fluxos reais da plataforma com o Serpro em modo mock
 * (imposto em resolveAmbienteTenant). Se, por qualquer caminho, uma chamada
 * chegar à camada HTTP de um serviço governamental dentro do demo, ela é
 * recusada aqui — antes do fetch. Fail-closed: nunca degrada para "segue".
 */
const { getTenantContext } = require('./tenant-context');

function emTenantDemo() {
  return getTenantContext()?.tenant?.ambiente_tipo === 'demo';
}

function bloquearRedeExternaNoDemo(destino) {
  if (!emTenantDemo()) return;
  const err = new Error(`Chamada externa bloqueada no ambiente de demonstração (${destino}).`);
  err.status = 403;
  err.statusCode = 403;
  err.code = 'DEMO_EXTERNAL_ACTION_BLOCKED';
  throw err;
}

module.exports = { emTenantDemo, bloquearRedeExternaNoDemo };
