/**
 * Utilitários de formatação para valores monetários.
 */
export function formatMoney(n) {
  if (n == null || isNaN(n)) return '—';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  }).format(n);
}

/** Formato numérico para input (sem R$), ex: "10.000,00" */
export function formatMoneyInput(n) {
  if (n == null || isNaN(n)) return '';
  return formatMoney(n).replace(/^\s*R\$\s*/, '');
}

/**
 * Converte string em número. Aceita formato BR (10.000,00) e raw (10000).
 */
export function parseMoney(v) {
  if (v == null || v === '') return 0;
  let s = String(v).replace(/[^\d,.]/g, '');
  const hasComma = s.includes(',');
  if (hasComma) {
    const [intPart, decPart] = s.split(',');
    s = (intPart || '').replace(/\./g, '') + '.' + (decPart || '0');
  } else {
    s = s.replace(/\./g, '');
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
