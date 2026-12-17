'use client';

import { useState } from 'react';
import { calcLucroPresumido, PRESETS_LUCRO_PRESUMIDO } from '../utils/calcLucroPresumido';
import { formatMoney, parseMoney } from '../utils/format';
import InputMonetario from './InputMonetario';
import CardFormulas from './CardFormulas';

const OPCOES_TIPO = [
  { id: 'servicos', label: 'Serviços (32%/32%)' },
  { id: 'comercio', label: 'Comércio (8%/12%)' },
  { id: 'industria', label: 'Indústria (8%/12%)' },
  { id: 'transporte_cargas', label: 'Transporte Cargas (8%/12%)' },
  { id: 'transporte_passageiros', label: 'Transporte Passageiros (16%/12%)' },
];

const TRIMESTRES = [
  { id: 1, label: '1º Trimestre', meses: ['Janeiro', 'Fevereiro', 'Março'] },
  { id: 2, label: '2º Trimestre', meses: ['Abril', 'Maio', 'Junho'] },
  { id: 3, label: '3º Trimestre', meses: ['Julho', 'Agosto', 'Setembro'] },
  { id: 4, label: '4º Trimestre', meses: ['Outubro', 'Novembro', 'Dezembro'] },
];

const TEM_ISS = ['servicos', 'transporte_cargas', 'transporte_passageiros'];
const TEM_ICMS = ['comercio', 'industria'];

function getAnos() {
  const anoAtual = new Date().getFullYear();
  const anos = [];
  for (let a = anoAtual - 2; a <= anoAtual + 1; a++) anos.push(a);
  return anos;
}

export default function CalculadoraLucroPresumido() {
  const anoAtual = new Date().getFullYear();
  const trimestreAtual = Math.ceil((new Date().getMonth() + 1) / 3);

  const [ano, setAno] = useState(anoAtual);
  const [trimestre, setTrimestre] = useState(trimestreAtual);
  const [receita1, setReceita1] = useState('');
  const [receita2, setReceita2] = useState('');
  const [receita3, setReceita3] = useState('');
  const [tipo, setTipo] = useState('servicos');
  const [aliquotaIss, setAliquotaIss] = useState('0');
  const [aliquotaIcms, setAliquotaIcms] = useState('0');
  const [cumulativo, setCumulativo] = useState(true);

  const r1 = parseMoney(receita1);
  const r2 = parseMoney(receita2);
  const r3 = parseMoney(receita3);

  const preset = PRESETS_LUCRO_PRESUMIDO[tipo] || PRESETS_LUCRO_PRESUMIDO.servicos;
  const resultado = calcLucroPresumido({
    receitaMes1: r1,
    receitaMes2: r2,
    receitaMes3: r3,
    pctIrpj: preset.pctIrpj,
    pctCsll: preset.pctCsll,
    aliquotaIss: parseFloat(aliquotaIss) / 100 || 0,
    aliquotaIcms: parseFloat(aliquotaIcms) / 100 || 0,
    cumulativo,
  });

  const trimestreSel = TRIMESTRES.find((t) => t.id === trimestre) || TRIMESTRES[0];
  const totalTrimestralIRPJCSLL = resultado ? resultado.irpjTrimestral + resultado.adicionalIrpjTrimestral + resultado.csllTrimestral : 0;

  const dadosFormulas = resultado
    ? { ...resultado, pctIrpj: preset.pctIrpj, pctCsll: preset.pctCsll, cumulativo }
    : null;

  return (
    <div className="calc-tributos-layout">
      <div className="calc-tributos-card">
      <h2 className="calc-tributos-card-title">Lucro Presumido</h2>

      <div className="calc-tributos-periodo-row">
        <div className="calc-tributos-field">
          <label>Ano</label>
          <select
            value={ano}
            onChange={(e) => setAno(Number(e.target.value))}
            className="calc-tributos-select"
          >
            {getAnos().map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </div>
        <div className="calc-tributos-field">
          <label>Trimestre</label>
          <select
            value={trimestre}
            onChange={(e) => setTrimestre(Number(e.target.value))}
            className="calc-tributos-select"
          >
            {TRIMESTRES.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="calc-tributos-field calc-tributos-field--full">
        <label>Tipo de atividade</label>
        <div className="calc-tributos-anexo-opcoes calc-tributos-anexo-opcoes--tipo-atividade">
          {OPCOES_TIPO.map((opt) => (
            <label key={opt.id} className="calc-tributos-radio">
              <input type="radio" name="lpTipo" checked={tipo === opt.id} onChange={() => setTipo(opt.id)} />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="calc-tributos-grid">
        <div className="calc-tributos-field">
          <label>{trimestreSel.meses[0]} — Receita bruta (R$)</label>
          <InputMonetario value={receita1} onChange={setReceita1} />
        </div>
        <div className="calc-tributos-field">
          <label>{trimestreSel.meses[1]} — Receita bruta (R$)</label>
          <InputMonetario value={receita2} onChange={setReceita2} />
        </div>
        <div className="calc-tributos-field">
          <label>{trimestreSel.meses[2]} — Receita bruta (R$)</label>
          <InputMonetario value={receita3} onChange={setReceita3} />
        </div>
        <span className="calc-tributos-hint calc-tributos-field--full">Para empresa nova ou início no meio do trimestre, preencha apenas o(s) mês(es) com atividade.</span>
        {TEM_ISS.includes(tipo) && (
          <div className="calc-tributos-field">
            <label>Alíquota ISS (%) — municipal</label>
            <input
              type="text"
              placeholder="Ex: 2 a 5"
              value={aliquotaIss}
              onChange={(e) => setAliquotaIss(e.target.value)}
            />
          </div>
        )}
        {TEM_ICMS.includes(tipo) && (
          <div className="calc-tributos-field">
            <label>Alíquota ICMS (%) — estadual</label>
            <input
              type="text"
              placeholder="Ex: 7, 12 ou 18"
              value={aliquotaIcms}
              onChange={(e) => setAliquotaIcms(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="calc-tributos-field">
        <label className="calc-tributos-check">
          <input type="checkbox" checked={cumulativo} onChange={(e) => setCumulativo(e.target.checked)} />
          <span>PIS/COFINS cumulativo (0,65% / 3%)</span>
        </label>
        <span className="calc-tributos-hint">Desmarque para não cumulativo (1,65% / 7,6%)</span>
      </div>

      {resultado && (
        <div className="calc-tributos-resultado">
          <h3>Resultado — {trimestreSel.label} de {ano}</h3>

          <div className="calc-tributos-resultado-grupo">
            <h4 className="calc-tributos-resultado-grupo-titulo">Impostos trimestrais (IRPJ e CSLL)</h4>
            <p className="calc-tributos-hint">Regime de competência trimestral. Adicional 10% sobre parcela que exceder R$ 20.000 por mês de atividade.</p>

            <div className="calc-tributos-resultado-bloco">
              <span className="calc-tributos-resultado-bloco-titulo">Informação</span>
              <div className="calc-tributos-resultado-grid">
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">Receita total do trimestre</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.receitaTrimestral)}</span>
                </div>
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">Meses com atividade</span>
                  <span className="calc-tributos-resultado-value">{resultado.mesesComReceita}</span>
                </div>
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">Limite do adicional</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.limiteBaseTrimestral)}</span>
                </div>
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">Base presumida</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.baseTrimestral)}</span>
                </div>
              </div>
            </div>

            <div className="calc-tributos-resultado-divider" />
            <div className="calc-tributos-resultado-bloco">
              <span className="calc-tributos-resultado-bloco-titulo">Impostos a pagar no trimestre</span>
              <div className="calc-tributos-resultado-grid">
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">IRPJ (15%)</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.irpjTrimestral)}</span>
                </div>
                {resultado.adicionalIrpjTrimestral > 0 && (
                  <div className="calc-tributos-resultado-item">
                    <span className="calc-tributos-resultado-label">Adicional IRPJ (10%)</span>
                    <span className="calc-tributos-resultado-value">{formatMoney(resultado.adicionalIrpjTrimestral)}</span>
                  </div>
                )}
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">CSLL (9%)</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.csllTrimestral)}</span>
                </div>
                <div className="calc-tributos-resultado-item calc-tributos-resultado-item--destaque">
                  <span className="calc-tributos-resultado-label">Total IRPJ + CSLL</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(totalTrimestralIRPJCSLL)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="calc-tributos-resultado-divider" />
          <div className="calc-tributos-resultado-grupo">
            <h4 className="calc-tributos-resultado-grupo-titulo">Impostos mensais (PIS, COFINS, ISS e/ou ICMS)</h4>
            <p className="calc-tributos-hint">Apuração mensal sobre cada mês individualmente.</p>
            <div className="calc-tributos-resultado-bloco">
              <span className="calc-tributos-resultado-bloco-titulo">Impostos mensais no período</span>
              <div className="calc-tributos-resultado-grid">
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">PIS {resultado.mesesComReceita === 1 ? '(no período)' : '(média/mês)'}</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.pisMensalMedio)}</span>
                </div>
                <div className="calc-tributos-resultado-item">
                  <span className="calc-tributos-resultado-label">COFINS {resultado.mesesComReceita === 1 ? '(no período)' : '(média/mês)'}</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.cofinsMensalMedio)}</span>
                </div>
                {resultado.issTrimestral > 0 && (
                  <div className="calc-tributos-resultado-item">
                    <span className="calc-tributos-resultado-label">ISS {resultado.mesesComReceita === 1 ? '(no período)' : '(média/mês)'}</span>
                    <span className="calc-tributos-resultado-value">{formatMoney(resultado.issMensalMedio)}</span>
                  </div>
                )}
                {resultado.icmsTrimestral > 0 && (
                  <div className="calc-tributos-resultado-item">
                    <span className="calc-tributos-resultado-label">ICMS {resultado.mesesComReceita === 1 ? '(no período)' : '(média/mês)'}</span>
                    <span className="calc-tributos-resultado-value">{formatMoney(resultado.icmsMensalMedio)}</span>
                  </div>
                )}
                <div className="calc-tributos-resultado-item calc-tributos-resultado-item--destaque">
                  <span className="calc-tributos-resultado-label">{resultado.mesesComReceita === 1 ? 'Total mensais no período' : 'Total mensais no trimestre'}</span>
                  <span className="calc-tributos-resultado-value">{formatMoney(resultado.pisTrimestral + resultado.cofinsTrimestral + resultado.issTrimestral + resultado.icmsTrimestral)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="calc-tributos-resultado-divider" />
          <div className="calc-tributos-resultado-item calc-tributos-resultado-item--destaque calc-tributos-resultado-total">
            <span className="calc-tributos-resultado-label">Total estimado no trimestre</span>
            <span className="calc-tributos-resultado-value">{formatMoney(resultado.totalTrimestral)}</span>
          </div>
        </div>
      )}
      </div>
      <CardFormulas tipo="lucro" dados={dadosFormulas} />
    </div>
  );
}
