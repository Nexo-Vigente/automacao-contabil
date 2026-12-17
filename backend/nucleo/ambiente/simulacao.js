/**
 * Chave única Simulado/Produção do escritório.
 *
 * Fonte única: `escritorios.serpro_ambiente`, editado em Configuração do escritório
 * (o tenant de demonstração é sempre Simulado). Todo módulo que fala com o governo
 * pergunta aqui:
 *
 *  - Simulado: Serpro (MIT, DCTFWeb, PGDAS-D, DAS, DEFIS, Situação fiscal, Caixa postal),
 *    eSocial e emissão de NFS-e respondem com dados simulados. Nada sai para o governo
 *    e nada custa. A leitura de notas (faturamento: Portal Nacional, SIEG) continua real.
 *  - Produção: tudo real, e só com a conexão cadastrada.
 *
 * `bloquearEnvioRealEmSimulacao` é a última barreira antes de cada chamada HTTP real:
 * se algum caminho escapar do simulado, a chamada é recusada (fail-closed).
 */
const { getTenantContext } = require('../tenant/tenant-context');
const { resolveAmbienteTenant } = require('../serpro/resolver-serpro-config');

/**
 * @param {object|null} [tenant] padrão: escritório da requisição atual
 * @returns {'mock'|'trial'|'producao'|null} null quando não há escritório no contexto
 */
function ambienteDoEscritorio(tenant) {
  const t = tenant !== undefined ? tenant : getTenantContext()?.tenant;
  if (!t) return null;
  return resolveAmbienteTenant(t);
}

/** @param {object|null} [tenant] */
function emSimulacao(tenant) {
  return ambienteDoEscritorio(tenant) === 'mock';
}

function bloquearEnvioRealEmSimulacao(destino) {
  const ambiente = ambienteDoEscritorio();
  // Sem escritório no contexto não se sabe se é Simulado ou Produção: na dúvida,
  // nada sai para o governo (fail-closed). Quem envia de verdade sempre roda
  // dentro de um escritório (requisição ou runWithTenantContext).
  if (ambiente === null) {
    const err = new Error(`Escritório não identificado: envio real bloqueado (${destino}).`);
    err.status = 409;
    err.statusCode = 409;
    err.code = 'ESCRITORIO_NAO_IDENTIFICADO';
    throw err;
  }
  if (ambiente !== 'mock') return;
  const err = new Error(`Ambiente Simulado: envio real bloqueado (${destino}).`);
  err.status = 409;
  err.statusCode = 409;
  err.code = 'SIMULACAO_ENVIO_REAL_BLOQUEADO';
  throw err;
}

module.exports = { ambienteDoEscritorio, emSimulacao, bloquearEnvioRealEmSimulacao };
