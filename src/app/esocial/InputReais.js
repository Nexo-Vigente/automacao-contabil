'use client';

/**
 * Campo de valor em reais com máscara por centavos (padrão do cálculo de pró-labore).
 * Digita só números → exibe "R$ 1.621,00". Entrega `number` (reais) ou `null` se vazio.
 */
export function reaisParaCentavos(valor) {
  if (valor == null || valor === '') return '';
  const n = Number(valor);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 100));
}

export function formatReais(valor) {
  if (valor == null || valor === '') return '';
  const n = Number(valor);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function InputReais({ value, onChange, className = 'eso-input', placeholder = 'R$ 0,00', ...rest }) {
  function aoDigitar(e) {
    const digitos = String(e.target.value).replace(/\D/g, '').slice(0, 12);
    onChange?.(digitos ? Number(digitos) / 100 : null);
  }

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      className={className}
      value={formatReais(value)}
      onChange={aoDigitar}
      placeholder={placeholder}
    />
  );
}
