/**
 * 🧹 SANITIZAÇÃO DE DADOS
 * Remove caracteres especiais e valida inputs
 */

/**
 * Remove caracteres não numéricos de um CNPJ
 */
function sanitizeCNPJ(cnpj) {
  if (!cnpj) return null;
  
  // Remove tudo que não é número
  const cleaned = cnpj.replace(/\D/g, '');
  
  // CNPJ deve ter exatamente 14 dígitos
  if (cleaned.length !== 14) {
    throw new Error('CNPJ inválido: deve conter 14 dígitos');
  }
  
  return cleaned;
}

/**
 * Valida e sanitiza email
 */
function sanitizeEmail(email) {
  if (!email) return null;
  
  const cleaned = email.trim().toLowerCase();
  
  // Validação básica de email
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleaned)) {
    throw new Error('Email inválido');
  }
  
  return cleaned;
}

/**
 * Sanitiza nome (remove caracteres especiais perigosos)
 */
function sanitizeName(name) {
  if (!name) return null;
  
  // Remove caracteres perigosos mas mantém acentos e espaços
  return name
    .trim()
    .replace(/[<>\"\']/g, '') // Remove < > " '
    .substring(0, 255); // Limita tamanho
}

/**
 * Sanitiza texto genérico (para razão social, nome fantasia, etc)
 */
function sanitizeText(text, maxLength = 255) {
  if (!text) return null;
  
  return text
    .trim()
    .replace(/[<>\"\']/g, '')
    .substring(0, maxLength);
}

/**
 * Valida se uma string é um JWT válido (formato básico)
 */
function isValidJWT(token) {
  if (!token) return false;
  
  const parts = token.split('.');
  return parts.length === 3;
}

module.exports = {
  sanitizeCNPJ,
  sanitizeEmail,
  sanitizeName,
  sanitizeText,
  isValidJWT
};
