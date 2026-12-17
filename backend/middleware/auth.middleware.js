/**
 * 🔐 MIDDLEWARE DE AUTENTICAÇÃO JWT
 * Valida token JWT em rotas protegidas
 */

const jwt = require('jsonwebtoken');
const { getUserByIdHash, sessaoAtiva } = require('../services/auth.service');
const { emailAutorizadoNoEscritorio } = require('../nucleo/seguranca/email-autorizado');
const logger = require('../utils/logger');
const segredos = require('../nucleo/seguranca/segredos');

/**
 * Middleware: Valida JWT token.
 * Quebra o token (userId = id_hash, googleId, appleId, email, name) e confere no banco.
 */
async function validateJWT(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return res.status(401).json({ error: 'Token não fornecido' });
    }
    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      return res.status(401).json({
        error: 'Formato de token inválido. Use: Bearer TOKEN'
      });
    }
    const token = parts[1];
    const decoded = jwt.verify(token, segredos.obter('JWT_SECRET'));
    const idHash = decoded.userId;
    if (!idHash) {
      return res.status(401).json({ error: 'Token inválido' });
    }
    const user = await getUserByIdHash(idHash);
    if (!user) {
      return res.status(401).json({ error: 'Usuário não encontrado' });
    }
    if (decoded.email !== user.email) {
      logger.request(req, 'AUTH_TOKEN_MISMATCH', ['Email do token não confere com o usuário']);
      return res.status(401).json({ error: 'Token inválido' });
    }
    const googleOk = (decoded.googleId == null && user.google_id == null) || decoded.googleId === user.google_id;
    const appleOk = (decoded.appleId == null && user.apple_id == null) || decoded.appleId === user.apple_id;
    if (!googleOk || !appleOk) {
      logger.request(req, 'AUTH_TOKEN_MISMATCH', ['Google/Apple ID do token não confere']);
      return res.status(401).json({ error: 'Token inválido' });
    }
    if (req.tenant && user.escritorio_id !== req.tenant.id) {
      logger.request(req, 'AUTH_TENANT_MISMATCH', [
        `user escritorio_id=${user.escritorio_id} tenant id=${req.tenant.id}`,
      ]);
      return res.status(403).json({
        error: 'Acesso negado',
        detalhe: 'Este usuário não pertence a este escritório.',
      });
    }
    // Tirar o e-mail da lista do escritório corta o acesso já, sem esperar o
    // token vencer (7 dias).
    if (req.tenant && !emailAutorizadoNoEscritorio(req.tenant, user.email)) {
      logger.request(req, 'AUTH_EMAIL_REVOGADO', [`Email: ${user.email}`]);
      return res.status(403).json({
        error: 'Acesso negado',
        detalhe: 'Este e-mail não está mais liberado neste escritório.',
      });
    }
    // Logout de verdade: token cuja sessão foi encerrada não vale mais.
    if (!(await sessaoAtiva(token))) {
      logger.request(req, 'AUTH_SESSAO_ENCERRADA', [`Email: ${user.email}`]);
      return res.status(401).json({ error: 'Sessão encerrada. Faça login novamente.' });
    }
    req.user = user;
    req.userId = user.id;
    req.token = token;
    // Log por request agora é do requestLog.middleware (status + duração, pós-resposta)
    next();
    
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      logger.request(req, 'AUTH_TOKEN_EXPIRED', [
        `expired_at: ${error.expiredAt || '—'}`,
      ]);
      return res.status(401).json({
        error: 'Token expirado. Faça login novamente.'
      });
    }
    if (error.name === 'JsonWebTokenError') {
      logger.request(req, 'AUTH_TOKEN_INVALID', [
        `motivo: ${error.message}`,
      ]);
      return res.status(401).json({
        error: 'Token inválido'
      });
    }
    logger.error('AUTH_JWT', error.message, req);
    return res.status(500).json({
      error: 'Erro ao validar autenticação'
    });
  }
}

/**
 * Middleware: Valida JWT opcional
 * Não bloqueia se não houver token, mas anexa usuário se houver
 */
async function optionalJWT(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) return next();
    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') return next();
    const token = parts[1];
    const decoded = jwt.verify(token, segredos.obter('JWT_SECRET'));
    const user = await getUserByIdHash(decoded.userId);
    if (user && decoded.email === user.email && (await sessaoAtiva(token))
      && (!req.tenant || (user.escritorio_id === req.tenant.id && emailAutorizadoNoEscritorio(req.tenant, user.email)))) {
      req.user = user;
      req.userId = user.id;
      req.token = token;
    }
    next();
  } catch (error) {
    next();
  }
}

module.exports = {
  validateJWT,
  optionalJWT
};
