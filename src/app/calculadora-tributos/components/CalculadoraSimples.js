'use client';

import { useState } from 'react';
import { calcSimplesNacional } from '../utils/calcSimplesNacional';
import { formatMoney, parseMoney } from '../utils/format';
import InputMonetario from './InputMonetario';
import CardFormulas from './CardFormulas';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';

export default function CalculadoraSimples() {
  const [receitaMes, setReceitaMes] = useState('');
  const [rbt12, setRbt12] = useState('');
  const [anexo, setAnexo] = useState('');
  const [temFatorR, setTemFatorR] = useState(false);
  const [folha12m, setFolha12m] = useState('');
  const [cnaeBusca, setCnaeBusca] = useState('');
  const [cnaeLoading, setCnaeLoading] = useState(false);
  const [cnaeResultados, setCnaeResultados] = useState([]);
  const [cnaeDropdown, setCnaeDropdown] = useState(false);

  // Empresa em início de atividade
  const [empresaInicio, setEmpresaInicio] = useState(false);
  const [mesesAtividade, setMesesAtividade] = useState(1);
  const [receitaAcumulada, setReceitaAcumulada] = useState('');
  const [folhaAcumulada, setFolhaAcumulada] = useState('');

  const resultado = calcSimplesNacional({
    receitaMes: parseMoney(receitaMes),
    rbt12: parseMoney(rbt12),
    anexo,
    temFatorR,
    folha12m: parseMoney(folha12m),
    empresaInicio,
    mesesAtividade: empresaInicio ? Math.min(11, Math.max(1, Number(mesesAtividade) || 1)) : 0,
    receitaAcumulada: empresaInicio ? parseMoney(receitaAcumulada) : 0,
    folhaAcumulada: empresaInicio ? parseMoney(folhaAcumulada) : 0,
  });

  async function buscarCnae() {
    const q = cnaeBusca?.trim();
    if (!q || q.length < 2) return;
    setCnaeLoading(true);
    setCnaeResultados([]);
    try {
      const res = await fetch(getApiUrl(`/api/cnae?q=${encodeURIComponent(q)}&limit=20`), { headers: getApiHeaders() });
      const json = await res.json();
      setCnaeResultados(Array.isArray(json.itens) ? json.itens : []);
      setCnaeDropdown(true);
    } catch (_) {
    } finally {
      setCnaeLoading(false);
    }
  }

  function selecionarCnae(item) {
    // Não preencher anexo pelo CNAE (base errava). Só identifica a atividade.
    setCnaeBusca(`${item.subclasse?.codigo || ''} - ${item.subclasse?.descricao || ''}`);
    setCnaeDropdown(false);
  }

  const dadosFormulas = resultado
    ? { ...resultado, receitaMes: parseMoney(receitaMes) }
    : null;

  return (
    <div className="calc-tributos-layout">
      <div className="calc-tributos-card">
      <h2 className="calc-tributos-card-title">Simples Nacional — DAS estimado</h2>

      <div className="calc-tributos-grid">
        <div className="calc-tributos-field">
          <label>Receita do mês (R$)</label>
          <InputMonetario value={receitaMes} onChange={setReceitaMes} />
        </div>
        {!empresaInicio && (
          <div className="calc-tributos-field">
            <label>Receita 12 meses - RBT12 (R$)</label>
            <InputMonetario value={rbt12} onChange={setRbt12} />
          </div>
        )}
      </div>

      {/* Empresa em início de atividade — Resolução CGSN 140/2018 */}
      <div className="calc-tributos-field calc-tributos-field--full">
        <label className="calc-tributos-check">
          <input
            type="checkbox"
            checked={empresaInicio}
            onChange={(e) => setEmpresaInicio(e.target.checked)}
          />
          <span>Empresa em início de atividade (menos de 12 meses) — aplicar projeção CGSN 140/2018</span>
        </label>
      </div>

      {empresaInicio && (
        <div className="calc-tributos-grid calc-tributos-empresa-nova">
          <div className="calc-tributos-field">
            <label>Meses de atividade (1 a 11)</label>
            <select
              value={mesesAtividade}
              onChange={(e) => setMesesAtividade(Number(e.target.value))}
              className="calc-tributos-select"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((m) => (
                <option key={m} value={m}>
                  {m} {m === 1 ? 'mês' : 'meses'}
                </option>
              ))}
            </select>
          </div>
          <div className="calc-tributos-field">
            <label>Receita acumulada até o mês (R$)</label>
            <InputMonetario value={receitaAcumulada} onChange={setReceitaAcumulada} />
            <span className="calc-tributos-hint">
              {mesesAtividade === 1
                ? 'Use a receita do mês (projeção: × 12)'
                : `Média × 12 para projeção anual`}
            </span>
          </div>
          {temFatorR && anexo === 'V' && (
            <div className="calc-tributos-field">
              <label>Folha acumulada até o mês (R$)</label>
              <InputMonetario value={folhaAcumulada} onChange={setFolhaAcumulada} />
              <span className="calc-tributos-hint">
                {mesesAtividade === 1
                  ? 'Folha do mês (projeção: × 12)'
                  : `Média × 12 para Fator R`}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="calc-tributos-field calc-tributos-field--full">
        <label>Anexo</label>
        <div className="calc-tributos-anexo-opcoes">
          {['I', 'II', 'III', 'IV', 'V'].map((a) => (
            <label key={a} className="calc-tributos-radio">
              <input type="radio" name="anexo" checked={anexo === a} onChange={() => setAnexo(a)} />
              <span>Anexo {a}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="calc-tributos-field calc-tributos-field--full">
        <label>Ou busque por CNAE</label>
        <div className="calc-tributos-cnae-wrap">
          <input
            type="text"
            placeholder="Ex: contabilidade, 6920602"
            value={cnaeBusca}
            onChange={(e) => setCnaeBusca(e.target.value)}
            onFocus={() => cnaeResultados.length > 0 && setCnaeDropdown(true)}
          />
          <button type="button" className="calc-tributos-btn-buscar" onClick={buscarCnae} disabled={cnaeLoading}>
            {cnaeLoading ? 'Buscando...' : 'Buscar'}
          </button>
          {cnaeDropdown && cnaeResultados.length > 0 && (
            <div className="calc-tributos-cnae-dropdown">
              {cnaeResultados.map((item, i) => (
                <button
                  key={i}
                  type="button"
                  className="calc-tributos-cnae-item"
                  onClick={() => selecionarCnae(item)}
                >
                  <span className="calc-tributos-cnae-cod">{item.subclasse?.codigo}</span>
                  <span className="calc-tributos-cnae-desc">{item.subclasse?.descricao}</span>
                </button>
              ))}
              <button type="button" className="calc-tributos-cnae-fechar" onClick={() => setCnaeDropdown(false)}>
                Fechar
              </button>
            </div>
          )}
        </div>
      </div>

      {anexo === 'V' && (
        <div className="calc-tributos-field">
          <label className="calc-tributos-check">
            <input type="checkbox" checked={temFatorR} onChange={(e) => setTemFatorR(e.target.checked)} />
            <span>CNAE com Fator R (folha/receita ≥ 28% → Anexo III)</span>
          </label>
        </div>
      )}

      {/* Folha 12m manual — apenas quando NÃO é empresa em início */}
      {temFatorR && anexo === 'V' && !empresaInicio && (
        <div className="calc-tributos-grid calc-tributos-fator-r">
          <div className="calc-tributos-field">
            <label>Folha de salários 12 meses (R$)</label>
            <InputMonetario value={folha12m} onChange={setFolha12m} />
            <span className="calc-tributos-hint">Fator R = folha ÷ receita 12m. Se ≥ 28%, usa Anexo III</span>
          </div>
        </div>
      )}

      {resultado && (
        <div className="calc-tributos-resultado">
          <h3>Resultado</h3>
          <div className="calc-tributos-resultado-grid">
            {resultado.rbt12Projetado != null && (
              <div className="calc-tributos-resultado-item">
                <span className="calc-tributos-resultado-label">RBT12 projetado</span>
                <span className="calc-tributos-resultado-value">{formatMoney(resultado.rbt12Projetado)}</span>
              </div>
            )}
            <div className="calc-tributos-resultado-item">
              <span className="calc-tributos-resultado-label">Faixa (até RBT12)</span>
              <span className="calc-tributos-resultado-value">{formatMoney(resultado.rbt12Ate)}</span>
            </div>
            <div className="calc-tributos-resultado-item">
              <span className="calc-tributos-resultado-label">Anexo efetivo</span>
              <span className="calc-tributos-resultado-value">{resultado.anexoEfetivo}</span>
            </div>
            {resultado.fatorR != null && (
              <div className="calc-tributos-resultado-item">
                <span className="calc-tributos-resultado-label">Fator R</span>
                <span className="calc-tributos-resultado-value">{(resultado.fatorR * 100).toFixed(1)}%</span>
              </div>
            )}
            <div className="calc-tributos-resultado-item">
              <span className="calc-tributos-resultado-label">Alíquota efetiva</span>
              <span className="calc-tributos-resultado-value">{(resultado.aliquotaEfetiva * 100).toFixed(2)}%</span>
            </div>
            <div className="calc-tributos-resultado-item calc-tributos-resultado-item--destaque">
              <span className="calc-tributos-resultado-label">DAS estimado</span>
              <span className="calc-tributos-resultado-value">{formatMoney(resultado.das)}</span>
            </div>
          </div>
        </div>
      )}
      </div>
      <CardFormulas tipo="simples" dados={dadosFormulas} />
    </div>
  );
}
