/**
 * Aplicação Express: middlewares e montagem de rotas.
 */
const express = require('express');
const compression = require('compression');
const routes = require('./routes');

// 🔐 Middlewares de segurança
const {
  configureCORS,
  rateLimiter,
  validateAppOriginOrSecret,
  blockAPITools,
  securityLogger
} = require('./middleware/security.middleware');

const { validateJWT } = require('./middleware/auth.middleware');

const app = express();

// Trust proxy (Nginx) - necessário para rate-limit com X-Forwarded-For
app.set('trust proxy', 1);

// 🛡️ CAMADA 1: CORS restritivo
configureCORS(app);

// 🛡️ CAMADA 2: Rate limiting global
app.use(rateLimiter);

// 🛡️ CAMADA 3: Logging de segurança
app.use(securityLogger);

// 🛡️ CAMADA 4: Bloqueia ferramentas de API
app.use(blockAPITools);

// ⚙️ Middlewares padrão
app.use(express.json({ limit: '32mb' }));

// 🗜️ Compressão gzip — payloads grandes (quadro/empresas com 200 empresas) trafegam menores.
// Antes das rotas /api; o default do `compression` respeita Content-Type (não recomprime
// binário já comprimido) e honra o cabeçalho `Content-Encoding` já setado (downloads PDF).
app.use(compression());

// 📋 Log estruturado por request (status + duração + resumo, anti-spam)
// Substitui o antigo logger.acesso(). Desligar: LOG_ACESSO=0.
const { requestLogMiddleware } = require('./middleware/requestLog.middleware');
app.use('/api', requestLogMiddleware);

// 🛡️ CAMADA 5: APP_SECRET / ORIGIN — todas as rotas /api (incl. públicas)
// Permite: Origin em ALLOWED_ORIGINS (web) OU X-App-Secret válido (app mobile)
app.use('/api', validateAppOriginOrSecret);

// 🏢 CAMADA 5.5: RESOLUÇÃO DE TENANT (multi-tenant)
// Resolve o escritório pelo subdomínio (prod) ou DEV_TENANT (dev) e anexa
// req.tenant + req.db.{central,referencia,tenant}. Fail-soft em dev.
const { tenantMiddleware } = require('./middleware/tenant.middleware');
app.use('/api', tenantMiddleware);

// 🛡️ CAMADA 6: PROTEÇÃO JWT SELETIVA
// Libera: /api/auth/* + /api/agenda/* + /api/cnae/* + /api/leis/* + /api/leitor-lei/* + /api/noticias/* (público)
// Protege: TODAS as outras rotas /api/*
app.use('/api', (req, res, next) => {
  // Rotas públicas (sem login)
  if (
    req.path.startsWith('/auth') ||
    req.path.startsWith('/agenda') ||
    req.path.startsWith('/cnae') ||
    req.path.startsWith('/leis') ||
    req.path.startsWith('/leitor-lei') ||
    req.path.startsWith('/noticias') ||
    req.path.startsWith('/tenant')
  ) {
    return next();
  }
  
  // TODAS as outras rotas exigem JWT
  validateJWT(req, res, next);
});

// Tenant demo pode calcular, editar e gerar documentos locais, mas jamais
// aciona Receita/Serpro/eSocial/SIEG ou mensageria externa.
const { demoSafetyMiddleware } = require('./middleware/demoSafety.middleware');
app.use('/api', demoSafetyMiddleware);

const { loadSerproContextMiddleware } = require('./middleware/serproContext.middleware');
app.use('/api', loadSerproContextMiddleware);

// 📡 Rotas
app.use('/api', routes);

// ❤️ Health check (sem proteção)
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'nexo-automacao-contabil' });
});

module.exports = app;
