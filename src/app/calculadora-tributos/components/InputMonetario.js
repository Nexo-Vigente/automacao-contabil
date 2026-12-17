'use client';

import { useRef, useState } from 'react';
import { formatMoneyInput, parseMoney } from '../utils/format';

/**
 * Input monetário: R$ sempre visível.
 * Enquanto digita: mostra valor bruto (ex: 10000) para permitir qualquer valor.
 * Ao sair (blur): formata para ex: 10.000,00.
 */
export default function InputMonetario({ value, onChange, id }) {
  const inputRef = useRef(null);
  const [focado, setFocado] = useState(false);

  const num = parseMoney(value);

  let displayValue;
  if (focado) {
    displayValue = value ?? '';
  } else {
    displayValue = value === '' || value == null ? '' : formatMoneyInput(num);
  }

  function handleFocus() {
    setFocado(true);
    if (value != null && String(value).trim() !== '') {
      const n = parseMoney(value);
      const raw = n % 1 === 0 ? String(Math.round(n)) : String(n).replace('.', ',');
      onChange(raw);
    }
  }

  function handleBlur() {
    setFocado(false);
    const n = parseMoney(value);
    if (String(value || '').trim() !== '') {
      onChange(n === 0 ? '0' : formatMoneyInput(n));
    }
  }

  function handleChange(e) {
    const raw = e.target.value;
    if (raw.trim() === '') {
      onChange('');
      return;
    }
    onChange(raw);
  }

  return (
    <div
      className="calc-tributos-money-wrap"
      onClick={() => inputRef.current?.focus()}
    >
      <span className="calc-tributos-money-prefix">R$</span>
      <input
        ref={inputRef}
        type="text"
        id={id}
        inputMode="decimal"
        placeholder="0,00"
        value={displayValue}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className="calc-tributos-money-input"
      />
    </div>
  );
}
