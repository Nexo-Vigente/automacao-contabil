/**
 * 🍎 APPLE SIGN-IN SERVICE
 * Valida tokens do Apple Sign-In (iOS/macOS)
 * Usa jwks-rsa para conversão correta das chaves públicas da Apple
 */

const jwt = require('jsonwebtoken');
const jwksClient = require('jwks-rsa');

// Bundle ID do app iOS (com.iacontabil.ios)
const BUNDLE_ID_IOS = 'com.iacontabil.ios';

// JWKS Client para buscar chaves públicas da Apple
const jwksClientInstance = jwksClient({
  jwksUri: 'https://appleid.apple.com/auth/keys',
  cache: true,
  cacheMaxEntries: 5,
  cacheMaxAge: 10 * 60 * 1000, // 10 minutos
});

/**
 * Obtém a chave pública da Apple para o kid do token
 */
function getAppleSigningKey(kid) {
  return new Promise((resolve, reject) => {
    jwksClientInstance.getSigningKey(kid, (err, key) => {
      if (err) return reject(err);
      const pubKey = key.getPublicKey();
      resolve(pubKey);
    });
  });
}

/**
 * Valida se o audience do token é aceito
 * iOS envia Bundle ID, Web envia Service ID
 */
function isAudienceValid(tokenAudience) {
  const clientId = process.env.APPLE_CLIENT_ID;
  const validIds = [BUNDLE_ID_IOS];
  if (clientId && clientId !== BUNDLE_ID_IOS) {
    validIds.push(clientId);
  }

  if (typeof tokenAudience === 'string') {
    return validIds.includes(tokenAudience);
  }
  if (Array.isArray(tokenAudience)) {
    return tokenAudience.some((aud) => validIds.includes(aud));
  }
  return false;
}

/**
 * Valida token do Apple Sign-In e retorna dados do usuário
 */
async function verifyAppleToken(identityToken) {
  try {
    const decoded = jwt.decode(identityToken, { complete: true });

    if (!decoded || !decoded.header || !decoded.header.kid) {
      throw new Error('Token Apple inválido: estrutura incorreta');
    }

    const kid = decoded.header.kid;
    const publicKey = await getAppleSigningKey(kid);

    // Validação manual de audience (iOS usa Bundle ID)
    const tokenAudience = decoded.payload?.aud;
    if (!tokenAudience || !isAudienceValid(tokenAudience)) {
      throw new Error(
        `Token Apple inválido: audience não corresponde. Esperado: ${BUNDLE_ID_IOS} ou APPLE_CLIENT_ID, Recebido: ${tokenAudience}`
      );
    }

    const payload = jwt.verify(identityToken, publicKey, {
      algorithms: ['RS256'],
      issuer: 'https://appleid.apple.com',
      audience: false, // Validado manualmente acima
    });

    if (payload.email && !(payload.email_verified === 'true' || payload.email_verified === true)) {
      throw new Error('Token Apple inválido: e-mail não verificado');
    }

    return {
      appleId: payload.sub,
      email: payload.email || null,
      emailVerified: payload.email_verified === 'true' || payload.email_verified === true,
      name: null, // Apple não fornece nome no token
      picture: null,
      authPlatform: (Array.isArray(tokenAudience)
        ? tokenAudience.includes(BUNDLE_ID_IOS)
        : tokenAudience === BUNDLE_ID_IOS) ? 'mobile' : 'web',
    };
  } catch (error) {
    console.error('❌ Erro ao verificar token Apple:', error.message);
    if (error.message?.includes('jwt expired')) {
      throw new Error('Token Apple expirado. Faça login novamente.');
    }
    throw new Error(error.message || 'Token Apple inválido ou expirado');
  }
}

/**
 * Verifica se o token é válido (sem extrair dados)
 */
async function isValidAppleToken(token) {
  try {
    await verifyAppleToken(token);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  verifyAppleToken,
  isValidAppleToken,
};
