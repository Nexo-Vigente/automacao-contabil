/**
 * Autenticação Serpro (OAuth2 + certificado e-CNPJ) com cache em memória POR ESCRITÓRIO.
 */
const https = require('https');
const fs = require('fs');
const fetch = require('node-fetch');
const { bloquearRedeExternaNoDemo } = require('../../../nucleo/tenant/demo-guard');
const { bloquearEnvioRealEmSimulacao } = require('../../../nucleo/ambiente/simulacao');
const { getConfig, getTrialBearer } = require('./serpro-config');

/** @type {Map<string, { accessToken: string|null, jwtToken: string|null, expiresAt: number }>} */
const tokenCaches = new Map();

function cacheKeyFromCfg(cfg) {
  if (cfg?.tenantKey) return cfg.tenantKey;
  const cnpj = cfg?.cnpjContratante || '';
  const keyTail = (cfg?.consumerKey || '').slice(-8);
  return `legacy_${cnpj}_${keyTail}`;
}

function getCacheEntry(cfg) {
  const key = cacheKeyFromCfg(cfg);
  if (!tokenCaches.has(key)) {
    tokenCaches.set(key, { accessToken: null, jwtToken: null, expiresAt: 0 });
  }
  return { key, entry: tokenCaches.get(key) };
}

function resolvePfxBuffer(cfg) {
  if (cfg.certPfxBuffer?.length) return cfg.certPfxBuffer;
  if (cfg.certPath && fs.existsSync(cfg.certPath)) {
    return fs.readFileSync(cfg.certPath);
  }
  return null;
}

function createHttpsAgent(cfg) {
  // Trial/mock: sem mTLS. O gateway trial não pede certificado — exigir um aqui
  // era o que forçava o dev a configurar o cert de PRODUÇÃO pra "testar".
  // `undefined` faz o node-fetch usar o agent padrão (TLS normal, sem cert cliente).
  if (cfg?.ambiente === 'trial' || cfg?.mock) return undefined;
  const pfx = resolvePfxBuffer(cfg);
  if (!pfx) {
    throw new Error('Certificado Serpro não configurado.');
  }
  return new https.Agent({
    pfx,
    passphrase: cfg.certPassword || '',
    rejectUnauthorized: true,
  });
}

function assertCredentials(cfgIn) {
  const cfg = cfgIn || getConfig();
  if (cfg.mock) return cfg;
  // Trial não tem credencial: sem consumerKey/secret, sem certificado, sem CNPJ
  // do contratante. Exigir qualquer coisa aqui derruba o trial pra produção.
  if (cfg.ambiente === 'trial') return cfg;
  if (!cfg.consumerKey || !cfg.consumerSecret) {
    throw new Error(
      'Credenciais Serpro ausentes. Cadastre o certificado do escritório na plataforma.'
    );
  }
  const pfx = resolvePfxBuffer(cfg);
  if (!pfx) {
    throw new Error(
      cfg.certPath
        ? `Certificado Serpro não encontrado em SERPRO_CERT_PATH (${cfg.certPath}).`
        : 'Certificado Serpro não configurado.'
    );
  }
  if (!cfg.certPassword) {
    throw new Error('Senha do certificado A1 ausente.');
  }
  if (cfg.cnpjContratante.length !== 14) {
    throw new Error('CNPJ contratante inválido (14 dígitos).');
  }
  return cfg;
}

/**
 * @param {boolean} [forceRefresh]
 * @param {object} [cfgOverride] config explícita (teste pós-cadastro)
 * @returns {Promise<{ accessToken: string, jwtToken: string, expiresIn: number, mock?: boolean }>}
 */
async function getTokens(forceRefresh = false, cfgOverride = null) {
  const cfg = cfgOverride || getConfig();
  if (cfg.mock) {
    return {
      accessToken: 'mock-access-token',
      jwtToken: 'mock-jwt-token',
      expiresIn: 3600,
      mock: true,
    };
  }

  // ⚠️ TRIAL — tratado ANTES do assertCredentials, de propósito.
  // O trial NÃO autentica: sem OAuth (não chama cfg.authUrl), sem certificado,
  // sem consumerKey/secret. Só o Bearer fixo público. Antes disso ele caía no
  // fluxo de produção e autenticava com a chave PAGA contra o authUrl de
  // produção — o token voltava e o gateway trial respondia
  // `403 / 900908 — API Subscription validation failed`.
  //
  // jwtToken: null → integra-contador.service.js só manda o header `jwt_token`
  // se ele existir (o trial não exige; produção sim).
  // Não passa pelo cache (getCacheEntry) — token fixo não expira e não pode
  // dividir slot com o token real de produção.
  if (cfg.ambiente === 'trial') {
    return {
      accessToken: getTrialBearer(),
      jwtToken: null,
      expiresIn: 3600,
      trial: true,
    };
  }

  assertCredentials(cfg);

  const { key, entry } = getCacheEntry(cfg);
  const now = Date.now();
  if (
    !forceRefresh &&
    !cfgOverride &&
    entry.accessToken &&
    entry.jwtToken &&
    entry.expiresAt > now + 60_000
  ) {
    return {
      accessToken: entry.accessToken,
      jwtToken: entry.jwtToken,
      expiresIn: Math.floor((entry.expiresAt - now) / 1000),
    };
  }

  const basic = Buffer.from(
    `${cfg.consumerKey}:${cfg.consumerSecret}`,
    'utf8'
  ).toString('base64');

  const agent = createHttpsAgent(cfg);

  bloquearRedeExternaNoDemo('Serpro autenticação');
  bloquearEnvioRealEmSimulacao('Serpro autenticação');
  const res = await fetch(cfg.authUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Role-Type': 'TERCEIROS',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    agent,
  });

  const text = await res.text();
  let data = {};
  if (text && text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(
        `Resposta inválida na autenticação Serpro (HTTP ${res.status}).`
      );
    }
  }

  if (!res.ok) {
    const msg =
      data.error_description ||
      data.message ||
      data.error ||
      text.slice(0, 200) ||
      `HTTP ${res.status}`;
    throw new Error(`Falha na autenticação Serpro: ${msg}`);
  }

  const accessToken = data.access_token;
  const jwtToken = data.jwt_token;
  const expiresIn = Number(data.expires_in) || 1800;

  // Só produção chega aqui (mock/trial retornam antes) → jwt_token é obrigatório.
  if (!accessToken || !jwtToken) {
    throw new Error('Autenticação Serpro não retornou access_token ou jwt_token.');
  }

  if (!cfgOverride) {
    tokenCaches.set(key, {
      accessToken,
      jwtToken,
      expiresAt: Date.now() + expiresIn * 1000,
    });
  }

  return { accessToken, jwtToken, expiresIn };
}

/**
 * @param {string} [tenantKey] — se omitido, limpa todos os caches (compat legado)
 */
function clearTokenCache(tenantKey) {
  if (tenantKey) {
    tokenCaches.delete(tenantKey);
    return;
  }
  tokenCaches.clear();
}

module.exports = {
  getTokens,
  clearTokenCache,
  assertCredentials,
  createHttpsAgent,
  getConfig,
  cacheKeyFromCfg,
};
