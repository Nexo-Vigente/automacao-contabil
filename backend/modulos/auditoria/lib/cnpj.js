/**
 * CNPJ — normalização, dígito verificador, extração do texto e conferência.
 * Migrado de auditoria-das-validacao.service.js (Auditoria por validador).
 */

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function normalizarCnpj(v) {
  const d = onlyDigits(v);
  return d.length === 14 ? d : null;
}

/** CNPJ com DV correto — descarta timestamps de 14 dígitos no texto do PDF. */
function cnpjDvValido(v) {
  const d = onlyDigits(v);
  if (d.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(d)) return false;
  const dv = (base, pesos) => {
    const soma = pesos.reduce((acc, p, i) => acc + Number(base[i]) * p, 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const p2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  if (dv(d.slice(0, 12), p1) !== Number(d[12])) return false;
  return dv(d.slice(0, 13), p2) === Number(d[13]);
}

function extrairCnpjsDeTexto(texto) {
  const found = new Set();
  const t = String(texto || '');
  const reFmt = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g;
  let m;
  while ((m = reFmt.exec(t)) !== null) {
    const c = normalizarCnpj(m[0]);
    if (c && cnpjDvValido(c)) found.add(c);
  }
  const reLabel = /CNPJ[:\s]*([\d./-]{14,20})/gi;
  while ((m = reLabel.exec(t)) !== null) {
    const c = normalizarCnpj(m[1]);
    if (c && cnpjDvValido(c)) found.add(c);
  }
  const reCpfCnpj = /CPF\s*\/\s*CNPJ[:\s]*([\d./-]{14,20})/gi;
  while ((m = reCpfCnpj.exec(t)) !== null) {
    const c = normalizarCnpj(m[1]);
    if (c && cnpjDvValido(c)) found.add(c);
  }
  return [...found];
}

/** Confere CNPJ do documento contra o da empresa; empurra erro claro em `erros`. */
function conferirCnpj(cnpjEsperado, candidatos, erros, regime = 'sn') {
  const esp = normalizarCnpj(cnpjEsperado);
  if (!esp) {
    erros.push('CNPJ da empresa não cadastrado.');
    return null;
  }
  const lista = candidatos.map(normalizarCnpj).filter(Boolean);
  if (!lista.length) {
    erros.push(
      regime === 'mei'
        ? 'CNPJ não identificado no documento. Envie uma guia PGMEI nítida e completa.'
        : 'CNPJ não identificado no documento. Envie o documento completo e com boa legibilidade.'
    );
    return null;
  }
  if (lista.includes(esp)) return esp;
  erros.push(`CNPJ do documento (${lista[0]}) não confere com a empresa (${esp}).`);
  return lista[0];
}

module.exports = {
  onlyDigits,
  normalizarCnpj,
  cnpjDvValido,
  extrairCnpjsDeTexto,
  conferirCnpj,
};
