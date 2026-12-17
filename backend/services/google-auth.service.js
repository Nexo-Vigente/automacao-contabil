/**
 * 🔐 GOOGLE OAUTH SERVICE
 * Valida tokens do Google OAuth (Web + Android + iOS)
 */

const { OAuth2Client } = require('google-auth-library');
const segredos = require('../nucleo/seguranca/segredos');

/** Lista de Client IDs aceitos (Web, Android Debug, Android Release, Android Play Store, iOS) */
function getAcceptedAudiences() {
  const ids = segredos.googleClientIds();
  const web = segredos.obter('GOOGLE_CLIENT_ID');
  return ids.length > 0 ? ids : (web ? [web] : []);
}

function isMobileAudience(audience) {
  return [
    segredos.obter('GOOGLE_CLIENT_ID_ANDROID'),
    segredos.obter('GOOGLE_CLIENT_ID_ANDROID_PROD'),
    segredos.obter('GOOGLE_CLIENT_ID_ANDROID_PLAY'),
    segredos.obter('GOOGLE_CLIENT_ID_IOS'),
  ].filter(Boolean).includes(audience);
}

/** Decodifica payload do JWT sem verificar (apenas para debug) */
function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

/**
 * Valida token do Google e retorna dados do usuário.
 * Tenta cada Client ID (Web, Android, iOS) em separado — google-auth-library não valida
 * array de audiences corretamente, causando "Wrong recipient" quando o token vem de iOS/Android.
 */
async function verifyGoogleToken(token) {
  const audiences = getAcceptedAudiences();
  let lastError = null;

  for (const audience of audiences) {
    try {
      const oauthClient = new OAuth2Client(audience);
      const ticket = await oauthClient.verifyIdToken({
        idToken: token,
        audience,
      });
      const payload = ticket.getPayload();
      // A lista de liberados é por e-mail: só vale e-mail que o Google comprovou.
      // Sem isso, alguém criaria uma conta Google com o e-mail de outra pessoa
      // (sem confirmar) e entraria no lugar dela.
      if (payload.email_verified !== true) {
        throw new Error('E-mail da conta Google não verificado');
      }
      return {
        googleId: payload.sub,
        email: payload.email,
        name: payload.name,
        picture: payload.picture,
        emailVerified: payload.email_verified,
        authPlatform: isMobileAudience(audience) ? 'mobile' : 'web',
      };
    } catch (err) {
      lastError = err;
      continue;
    }
  }

  const payload = decodeJwtPayload(token);
  const tokenAud = payload?.aud || '(não decodificável)';
  const audiencesConfig = audiences.length > 0 ? 'OK' : 'VAZIO';
  console.error('❌ Erro ao verificar token Google:', lastError?.message || 'audience inválido');
  console.error('   [DIAG] aud do token:', tokenAud);
  console.error('   [DIAG] audiences configurados:', audiencesConfig, '| IOS presente:', !!segredos.obter('GOOGLE_CLIENT_ID_IOS'));
  throw new Error('Token Google inválido ou expirado');
}

/**
 * Verifica se o token é válido (sem extrair dados)
 */
async function isValidGoogleToken(token) {
  try {
    await verifyGoogleToken(token);
    return true;
  } catch (error) {
    return false;
  }
}

module.exports = {
  verifyGoogleToken,
  isValidGoogleToken
};
