/**
 * Validação de segurança do PDF na auditoria fiscal (upload manual).
 * Reusa magic bytes do comprovante Receita — limite maior (15 MB) que cadastro.
 */
const { validarPdf } = require('../nucleo/seguranca/arquivo-seguro');

const MAX_BYTES_AUDITORIA = 15 * 1024 * 1024;

/**
 * @param {Buffer} buffer
 * @throws {Error} com .status quando não é PDF válido
 */
function validarPdfAuditoria(buffer) {
  return validarPdf(buffer, { maxBytes: MAX_BYTES_AUDITORIA });
}

module.exports = { validarPdfAuditoria, MAX_BYTES_AUDITORIA };
