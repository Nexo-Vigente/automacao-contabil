/**
 * Identifica empresas-modelo SANDBOX (MOCK SN/LP, trial, CNPJ fictício Serpro).
 * Usado para ocultar da carteira operacional — só testes.
 */

/** CNPJs fictícios do seed sandbox (00.000.000/0000-00, 0001-00, …). */
const CNPJ_PREFIXO_SANDBOX = /^0{11}/;

/**
 * @param {object} row — campos de empresas e/ou cartão (cnpj, observacao, nome_fantasia, razao_social, titulo)
 * @returns {boolean}
 */
function isEmpresaSandbox(row) {
  if (!row) return false;
  const obs = String(row.observacao || '').trim().toLowerCase();
  if (obs === 'sandbox') return true;

  const cnpj = String(row.cnpj || '').replace(/\D/g, '');
  if (cnpj.length === 14 && CNPJ_PREFIXO_SANDBOX.test(cnpj)) return true;

  const nome = `${row.nome_fantasia || ''} ${row.razao_social || ''} ${row.titulo || ''}`.toUpperCase();
  if (/\bMOCK\b/.test(nome)) return true;
  if (nome.includes('MOCK SANDBOX')) return true;

  return false;
}

module.exports = { isEmpresaSandbox, CNPJ_PREFIXO_SANDBOX };
