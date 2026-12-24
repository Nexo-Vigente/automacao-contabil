/**
 * 🛡️ MIDDLEWARE DE SEGURANÇA AVANÇADA
 * CORS + Rate Limiting + Validação de User-Agent + APP_SECRET
 */

const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const logger = require('../utils/logger');
const segredos = require('../nucleo/seguranca/segredos');

function timingSafeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) {
    const hash = (v) => crypto.createHash('sha256').update(v).digest();
    return crypto.timingSafeEqual(hash(bufA), hash(bufB));
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Configuração de CORS restritivo
 */
function configureCORS(app) {
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',').map(o => o.trim()).filter(Boolean);
  if (allowedOrigins.length === 0) {
    console.warn('[CORS] ALLOWED_ORIGINS vazio! Adicione em .env: ALLOWED_ORIGINS=http://localhost:3000');
  } else {
    console.log('[CORS] Origens permitidas:', allowedOrigins);
  }

  app.use((req, res, next) => {
    const origin = req.headers.origin;

    // Permite origins autorizadas
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    } else if (origin && req.method !== 'OPTIONS') {
      console.warn('[CORS] Origin bloqueada:', origin, '| Permitidas:', allowedOrigins.join(', ') || '(nenhuma)');
    }
    
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-App-Secret, X-Tenant-Slug, X-CI-Ambiente'
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Filename, X-Serpro-Custo, X-Serpro-Chamadas, X-Serpro-Resumo');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    
    // Preflight
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }
    
    next();
  });
  
}

/**
 * Rate Limiting global
 * Em development: 5.000 req/15min por IP (testes locais)
 * Em production: 100 req/15min por IP
 */
const defaultMax = process.env.NODE_ENV === 'development' ? 5000 : 100;
const rateLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 min
  max: parseInt(process.env.RATE_LIMIT_MAX) || defaultMax,
  message: {
    error: 'Muitas requisições deste IP. Tente novamente em alguns minutos.'
  },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate Limiting para rotas de autenticação (mais restritivo)
 */
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 10, // Máximo 10 tentativas de login
  message: {
    error: 'Muitas tentativas de login. Tente novamente em 15 minutos.'
  },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Middleware: Valida APP_SECRET
 * Garante que só o frontend desta instalação acessa a API.
 */
function validateAppSecret(req, res, next) {
  const appSecret = req.headers['x-app-secret'];
  
  if (!appSecret) {
    return res.status(403).json({
      error: 'Acesso negado: X-App-Secret ausente'
    });
  }
  
  if (!timingSafeCompare(appSecret, segredos.obter('APP_SECRET'))) {
    logger.request(req, 'SECURITY_APP_SECRET_INVALID', [
      'Tentativa de acesso com APP_SECRET inválido',
    ]);

    return res.status(403).json({
      error: 'Acesso negado: X-App-Secret inválido'
    });
  }
  
  next();
}

/**
 * Middleware: Apenas apps autorizados (web ou mobile)
 * Permite: Origin em ALLOWED_ORIGINS (web) OU X-App-Secret válido (mobile)
 * Se APP_SECRET não estiver definido no .env, não valida (modo compatível)
 */
function validateAppOriginOrSecret(req, res, next) {
  const appSecretEnv = segredos.obter('APP_SECRET');
  if (!appSecretEnv) {
    return next(); // Sem APP_SECRET configurado = não exige validação
  }

  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const appSecret = req.headers['x-app-secret'];
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);

  // Mobile: X-App-Secret válido (trim para espaço/quebra de linha)
  const secretTrimmed = (appSecret || '').trim();
  const envTrimmed = (appSecretEnv || '').trim();
  const appValido = secretTrimmed && timingSafeCompare(secretTrimmed, envTrimmed);

  // Web: Origin autorizada
  const originValida = origin && allowedOrigins.includes(origin);
  const refererOrigin = referer ? referer.replace(/\/[^/]*$/, '') : null;
  const refererValido = refererOrigin && allowedOrigins.some(allowed => refererOrigin.startsWith(allowed));

  if (appValido || originValida || refererValido) {
    return next();
  }

  logger.request(req, 'SECURITY_ORIGIN_OR_SECRET_INVALID', [
    'Acesso negado: nem Origin autorizada nem X-App-Secret válido',
    `Origin: ${origin || '(ausente)'} | Referer: ${referer ? referer.substring(0, 50) : '(ausente)'}`,
  ]);

  return res.status(403).json({
    error: 'Acesso negado: aplicação não autorizada'
  });
}

/**
 * Middleware: Bloqueia ferramentas de API (Postman, curl, etc)
 */
function blockAPITools(req, res, next) {
  const userAgent = req.headers['user-agent'] || '';
  
  const blockedAgents = [
    'postman',
    'insomnia',
    'curl',
    'wget',
    'python-requests',
    'httpie'
  ];
  
  const isBlocked = blockedAgents.some(agent => 
    userAgent.toLowerCase().includes(agent)
  );
  
  if (isBlocked) {
    logger.request(req, 'SECURITY_UA_BLOCKED', [
      'Ferramenta de API bloqueada',
      `User-Agent: ${userAgent.substring(0, 60)}...`,
    ]);

    return res.status(403).json({
      error: 'Acesso negado: User-Agent não autorizado'
    });
  }
  
  next();
}

/**
 * Middleware: Logging de segurança (rotas sensíveis).
 * /api/ia/chat não loga aqui — o log completo fica no IA_CHAT.
 */
function securityLogger(req, res, next) {
  const isIaChat = req.path === '/ia/chat' || req.path === '/chat';
  if (req.path.startsWith('/auth') || (req.path.startsWith('/ia') && !isIaChat)) {
    logger.request(req, 'REQUEST', []);
  }
  next();
}

module.exports = {
  configureCORS,
  rateLimiter,
  authRateLimiter,
  validateAppSecret,
  validateAppOriginOrSecret,
  blockAPITools,
  securityLogger
};
