/**
 * Verifica se um e-mail está autorizado a acessar um escritório (tenant).
 */
const { sanitizeEmail } = require('../../utils/sanitize');

class EmailNaoAutorizadoError extends Error {
  constructor(email) {
    super('Este e-mail não está autorizado a acessar este escritório.');
    this.name = 'EmailNaoAutorizadoError';
    this.code = 'EMAIL_NAO_AUTORIZADO';
    this.email = email;
  }
}

function normalizarEmailLista(emails) {
  if (!Array.isArray(emails)) return [];
  return emails
    .map((e) => (e || '').toString().trim().toLowerCase())
    .filter(Boolean);
}

/**
 * @param {{ emails_autorizados?: string[] }} tenant
 * @param {string} email
 * @returns {boolean}
 */
function emailAutorizadoNoEscritorio(tenant, email) {
  const permitidos = normalizarEmailLista(tenant?.emails_autorizados);
  if (permitidos.length === 0) return false;
  const limpo = sanitizeEmail(email).toLowerCase();
  return permitidos.includes(limpo);
}

/**
 * Lança EmailNaoAutorizadoError se não autorizado.
 * @param {{ id: number, emails_autorizados?: string[] }} tenant
 * @param {string} email
 */
function exigirEmailAutorizado(tenant, email) {
  if (!emailAutorizadoNoEscritorio(tenant, email)) {
    throw new EmailNaoAutorizadoError(email);
  }
}

module.exports = {
  EmailNaoAutorizadoError,
  emailAutorizadoNoEscritorio,
  exigirEmailAutorizado,
  normalizarEmailLista,
};
