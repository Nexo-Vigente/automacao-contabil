/**
 * Configuração Serpro Integra Contador (lê process.env ou contexto da requisição).
 */
const fs = require('fs');
const { getConfigFromContext } = require('../../../utils/serproRequestContext');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function readCertBufferFromPath(certPath) {
  if (!certPath || !fs.existsSync(certPath)) return null;
  try {
    return fs.readFileSync(certPath);
  } catch {
    return null;
  }
}

const GATEWAY_URLS = {
  producao: 'https://gateway.apiserpro.serpro.gov.br/integra-contador/v1',
  trial: 'https://gateway.apiserpro.serpro.gov.br/integra-contador-trial/v1',
};

/**
 * Bearer FIXO do ambiente trial. É uma chave ÚNICA e PÚBLICA, documentada pelo
 * Serpro (apicenter → quick_start / cenarios_trial) — não é segredo, não é a
 * chave do contratante e não é habilitada por chamado.
 *
 * Default HARDCODED de propósito: o trial precisa funcionar sem `.env`. Se
 * exigir configuração faria testes locais voltarem indevidamente para a
 * PRODUÇÃO PAGA, com custo operacional.
 */
const TRIAL_BEARER_DEFAULT = '06aef429-a981-3ec5-a1f8-71d38d86481e';

/**
 * CNPJ de teste dos cenários trial. O gateway trial é um serviço de fixtures:
 * só responde 200 ao JSON EXATO dos cenários — qualquer outro contratante
 * devolve `status:400 — "Dados inválidos. Utilize o json no menu Cenário"`.
 */
const TRIAL_CNPJ_DEFAULT = '00000000000000';

function getTrialBearer() {
  return (process.env.SERPRO_TRIAL_BEARER || '').trim() || TRIAL_BEARER_DEFAULT;
}

/**
 * Ambiente efetivo. PRODUÇÃO É EXPLÍCITA: só entra em `producao` com
 * `SERPRO_AMBIENTE=producao`. Qualquer outro caso (env vazio, typo, NODE_ENV
 * production sem a var) cai em trial/mock — errar tem que custar R$ 0.
 * @returns {'mock'|'trial'|'producao'}
 */
function resolveAmbiente() {
  const env = (process.env.SERPRO_AMBIENTE || '').trim().toLowerCase();
  if (env === 'producao') return 'producao';
  if (env === 'trial') return 'trial';
  if (env === 'mock') return 'mock';
  const mockLegado = process.env.SERPRO_MOCK === '1' || process.env.SERPRO_MOCK === 'true';
  if (mockLegado) return 'mock';
  return 'trial';
}

function getConfigFromEnv() {
  const ambiente = resolveAmbiente();
  const consumerKey = (process.env.SERPRO_CONSUMER_KEY || '').trim();
  const consumerSecret = (process.env.SERPRO_CONSUMER_SECRET || '').trim();
  const certPath = (process.env.SERPRO_CERT_PATH || '').trim();
  const certPassword = process.env.SERPRO_CERT_PASSWORD || '';
  const cnpjContratante = onlyDigits(
    process.env.SERPRO_CNPJ_CONTRATANTE || ''
  ).slice(0, 14);
  const authUrl =
    (process.env.SERPRO_AUTH_URL || '').trim() ||
    'https://autenticacao.sapi.serpro.gov.br/authenticate';
  const gatewayUrlExplicita = (process.env.SERPRO_GATEWAY_URL || '').trim();
  // Trial/mock: NUNCA herdar SERPRO_GATEWAY_URL de produção (lição das 13k).
  const gatewayUrl = (
    ambiente === 'trial'
      ? GATEWAY_URLS.trial
      : ambiente === 'mock'
        ? GATEWAY_URLS.trial
        : gatewayUrlExplicita || GATEWAY_URLS[ambiente] || GATEWAY_URLS.trial
  ).replace(/\/$/, '');
  const certExists = certPath ? fs.existsSync(certPath) : false;
  const certPfxBuffer = certExists ? readCertBufferFromPath(certPath) : null;
  const mock = ambiente === 'mock';

  return {
    source: consumerKey || certExists ? 'env' : 'none',
    ambiente,
    consumerKey,
    consumerSecret,
    certPath,
    certPfxBuffer,
    certPassword,
    cnpjContratante,
    authUrl,
    gatewayUrl,
    mock,
    certExists,
    razaoSocial: process.env.CPS_CONTRATADO_RAZAO || null,
    nomeFantasia: process.env.CPS_CI_MARCA_LINHA1 || 'Nexo Automação Contábil',
    certTitular: null,
    certValidoDe: null,
    certValidoAte: null,
    contadorNome: null,
    contadorCpf: null,
    contadorCrc: null,
    endereco: process.env.CPS_ESCRITORIO_ENDERECO || null,
    ready:
      mock ||
      ambiente === 'trial' ||
      (consumerKey &&
        consumerSecret &&
        certExists &&
        certPassword &&
        cnpjContratante.length === 14),
  };
}

function getConfig() {
  const ctxCfg = getConfigFromContext();
  if (ctxCfg) return ctxCfg;
  return getConfigFromEnv();
}

module.exports = {
  getConfig,
  getConfigFromEnv,
  onlyDigits,
  resolveAmbiente,
  getTrialBearer,
  GATEWAY_URLS,
  TRIAL_BEARER_DEFAULT,
  TRIAL_CNPJ_DEFAULT,
};
