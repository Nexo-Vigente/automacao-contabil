/**
 * Valores monetários BR — parse, tolerância e comparação. Migrado 1:1 de
 * lp-doc-validacao.service.js (conferência de ISS/MIT/EFD/parcelamento).
 */

function parseValorBr(raw, { permitirZero = false } = {}) {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim().replace(/[^\d,.-]/g, '');
  if (!s) return null;
  const norm = s.includes(',')
    ? s.replace(/\./g, '').replace(',', '.')
    : s;
  const n = Number(norm);
  if (!Number.isFinite(n)) return null;
  if (!permitirZero && n <= 0) return null;
  if (permitirZero && n < 0) return null;
  return Math.round(n * 100) / 100;
}

function toleranciaValor(esperado) {
  const e = Number(esperado) || 0;
  return Math.max(0.15, e * 0.015);
}

function valoresProximos(doc, esperado) {
  const d = Number(doc) || 0;
  const e = Number(esperado) || 0;
  return Math.abs(d - e) <= toleranciaValor(Math.max(d, e, 0.01));
}

function formatMoedaErro(v) {
  return `R$ ${(Number(v) || 0).toFixed(2).replace('.', ',')}`;
}

module.exports = { parseValorBr, toleranciaValor, valoresProximos, formatMoedaErro };
