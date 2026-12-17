'use client';

import { useState } from 'react';
import './calculadora-tributos.css';
import CalculadoraSimples from './components/CalculadoraSimples';
import CalculadoraLucroPresumido from './components/CalculadoraLucroPresumido';

export default function CalculadoraTributosPage() {
  const [tab, setTab] = useState('simples');

  return (
    <div className="calc-tributos-page calc-tributos-page--wide">
      <header className="calc-tributos-header">
        <h1 className="calc-tributos-title">Calculadora de Tributos</h1>
        <p className="calc-tributos-subtitle">Estime impostos para Simples Nacional e Lucro Presumido</p>
      </header>

      <div className="calc-tributos-tabs">
        <button
          type="button"
          className={`calc-tributos-tab ${tab === 'simples' ? 'calc-tributos-tab--active' : ''}`}
          onClick={() => setTab('simples')}
        >
          Simples Nacional
        </button>
        <button
          type="button"
          className={`calc-tributos-tab ${tab === 'lucro' ? 'calc-tributos-tab--active' : ''}`}
          onClick={() => setTab('lucro')}
        >
          Lucro Presumido
        </button>
      </div>

      <div className="calc-tributos-content">
        {tab === 'simples' && <CalculadoraSimples />}
        {tab === 'lucro' && <CalculadoraLucroPresumido />}
      </div>

      <p className="calc-tributos-disclaimer">Valores estimados. Consulte um contador para cálculos oficiais.</p>
    </div>
  );
}
