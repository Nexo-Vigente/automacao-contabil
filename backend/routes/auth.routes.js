/**
 * 🔐 ROTAS DE AUTENTICAÇÃO
 * Endpoints: Google OAuth + Apple Sign-In + Logout + User Info
 * Web: tenant pelo Host / X-Tenant-Slug.
 * App: tenant pelo e-mail autorizado quando o audience OAuth verificado é mobile.
 * Flags manuais existem somente no desenvolvimento local.
 */

const express = require('express');
const router = express.Router();

const { verifyGoogleToken } = require('../services/google-auth.service');
const { verifyAppleToken } = require('../services/apple-auth.service');
const {
  logAuthSuccess,
  createOrUpdateGoogleUser,
  createOrUpdateAppleUser,
  espelharUserNoTenant,
  generateJWT,
  createSession,
  invalidateSession,
  getChatConsumption,
  deleteUserByIdHash,
  EmailNaoAutorizadoError,
} = require('../services/auth.service');
const {
  MultiplosEscritoriosError,
  resolverTenantParaLogin,
  resumoTenant,
} = require('../nucleo/seguranca/login-tenant-por-email');
const { getUserOpenaiSummary } = require('../services/openai-usage.service');
const { validateJWT } = require('../middleware/auth.middleware');
const { authRateLimiter } = require('../middleware/security.middleware');
const logger = require('../utils/logger');

function responderErroAuth(res, req, error, provider) {
  if (error instanceof MultiplosEscritoriosError || error.code === 'MULTIPLOS_ESCRITORIOS') {
    logger.request(req, `AUTH_${provider}_ESCOLHER_TENANT`, [
      `Email: ${error.email || '—'}`,
      `opções: ${(error.escritorios || []).map((e) => e.slug).join(',')}`,
    ]);
    return res.status(409).json({
      success: false,
      error: 'Escolha o escritório',
      detalhe: error.message,
      needsTenantChoice: true,
      escritorios: error.escritorios || [],
    });
  }
  if (error instanceof EmailNaoAutorizadoError || error.code === 'EMAIL_NAO_AUTORIZADO') {
    logger.request(req, `AUTH_${provider}_BLOQUEADO`, [`Email não autorizado: ${error.email || '—'}`]);
    return res.status(403).json({
      error: 'Este e-mail não está autorizado a entrar. Se você é um novo cliente ou um novo usuário, entre em contato com o suporte para liberar seu acesso.',
      detalhe: 'O acesso à plataforma depende da liberação do e-mail pelo escritório responsável.',
      codigo: 'EMAIL_NAO_AUTORIZADO',
    });
  }
  if (error.code === 'TENANT_AUSENTE') {
    return res.status(404).json({
      error: 'Escritório não encontrado',
      detalhe: 'Nenhum escritório provisionado para este ambiente.',
    });
  }
  logger.request(req, `AUTH_${provider}_ERRO`, [`Detalhes: ${error.message}`]);
  return res.status(401).json({
    error: error.message || `Falha na autenticação com ${provider}`,
  });
}

function payloadAuthSucesso(user, jwtToken, tenant) {
  return {
    success: true,
    token: jwtToken,
    tenant: resumoTenant(tenant),
    user: {
      id: user.id_hash,
      email: user.email,
      name: user.name,
      picture: user.picture,
      chatMessagesUsed: user.chat_messages_used ?? 0,
      chatMessagesLimit: user.chat_messages_limit ?? 60,
      tenantSlug: tenant?.slug || null,
      tenantNome: tenant?.nome || null,
    },
  };
}

router.post('/google/login', authRateLimiter, async (req, res) => {
  try {
    const { idToken } = req.body;
    if (!idToken) {
      return res.status(400).json({ error: 'Token do Google não fornecido' });
    }

    const googleData = await verifyGoogleToken(idToken);
    const tenant = await resolverTenantParaLogin(req, googleData.email, googleData);

    const { user, isNewAccount } = await createOrUpdateGoogleUser(googleData, tenant);
    await espelharUserNoTenant(user, req.db?.tenant);
    const jwtToken = generateJWT(user, tenant);
    await createSession(user.id, jwtToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    logAuthSuccess(req, user, isNewAccount, 'Google');

    res.json(payloadAuthSucesso(user, jwtToken, tenant));
  } catch (error) {
    return responderErroAuth(res, req, error, 'GOOGLE');
  }
});

router.post('/apple/login', authRateLimiter, async (req, res) => {
  try {
    const { identityToken, user: userInfo } = req.body;
    if (!identityToken) {
      return res.status(400).json({ error: 'Token da Apple não fornecido' });
    }

    const appleData = await verifyAppleToken(identityToken);
    if (!appleData?.email) {
      return res.status(400).json({
        error: 'E-mail Apple indisponível',
        detalhe: 'Não foi possível obter o e-mail da conta Apple. Tente de novo ou use Google.',
      });
    }
    const tenant = await resolverTenantParaLogin(req, appleData.email, appleData);

    const { user, isNewAccount } = await createOrUpdateAppleUser(appleData, userInfo || {}, tenant);
    await espelharUserNoTenant(user, req.db?.tenant);
    const jwtToken = generateJWT(user, tenant);
    await createSession(user.id, jwtToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    logAuthSuccess(req, user, isNewAccount, 'Apple');

    res.json(payloadAuthSucesso(user, jwtToken, tenant));
  } catch (error) {
    return responderErroAuth(res, req, error, 'APPLE');
  }
});

router.post('/logout', validateJWT, async (req, res) => {
  try {
    await invalidateSession(req.token);
    logger.request(req, 'AUTH_LOGOUT', [`Email: ${req.user?.email || '—'}`]);
    res.json({ success: true, message: 'Logout realizado com sucesso' });
  } catch (error) {
    logger.error('AUTH_LOGOUT', error.message, req);
    res.status(500).json({ error: 'Erro ao realizar logout' });
  }
});

router.get('/me', validateJWT, async (req, res) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }
    res.json({
      success: true,
      user: {
        id: user.id_hash,
        email: user.email,
        name: user.name,
        picture: user.picture,
        chatMessagesUsed: user.chat_messages_used ?? 0,
        chatMessagesLimit: user.chat_messages_limit ?? 60,
        openaiSpendUsdLifetime:
          user.openai_spend_usd_lifetime != null ? parseFloat(user.openai_spend_usd_lifetime) : 0,
        openaiInputTokensLifetime: parseInt(user.openai_input_tokens_lifetime, 10) || 0,
        openaiOutputTokensLifetime: parseInt(user.openai_output_tokens_lifetime, 10) || 0,
        createdAt: user.created_at,
        lastLogin: user.last_login,
      },
    });
  } catch (error) {
    logger.error('AUTH_ME', error.message, req);
    res.status(500).json({ error: 'Erro ao buscar dados do usuário' });
  }
});

router.get('/openai-usage', validateJWT, async (req, res) => {
  try {
    const byModel = req.query?.byModel === '1' || req.query?.byModel === 'true';
    const data = await getUserOpenaiSummary(req.userId, { byModel });
    if (!data) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }
    return res.json({ success: true, ...data });
  } catch (error) {
    logger.error('AUTH_OPENAI_USAGE', error.message, req);
    return res.status(500).json({ error: 'Erro ao buscar uso OpenAI' });
  }
});

router.get('/consumo', validateJWT, async (req, res) => {
  try {
    const consumo = await getChatConsumption(req.userId);
    if (!consumo) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }
    res.json({ success: true, ...consumo });
  } catch (error) {
    logger.error('AUTH_CONSUMO', error.message, req);
    res.status(500).json({ error: 'Erro ao buscar consumo' });
  }
});

router.get('/status', validateJWT, (req, res) => {
  res.json({
    success: true,
    authenticated: true,
    userId: req.user?.id_hash,
  });
});

router.delete('/delete-account', validateJWT, async (req, res) => {
  try {
    const idHash = req.user?.id_hash;
    if (!idHash) {
      return res.status(400).json({ success: false, message: 'Usuário não identificado' });
    }
    const result = await deleteUserByIdHash(idHash);
    logger.request(req, 'AUTH_DELETE_ACCOUNT', [`Email: ${req.user?.email || '—'}`]);
    res.json(result);
  } catch (error) {
    logger.error('AUTH_DELETE_ACCOUNT', error.message, req);
    res.status(500).json({
      success: false,
      message: 'Erro ao excluir conta. Tente novamente.',
    });
  }
});

module.exports = router;
