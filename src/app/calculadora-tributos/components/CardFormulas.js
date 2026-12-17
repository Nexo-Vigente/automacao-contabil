'use client';

import { formatMoney } from '../utils/format';
import './CardFormulas.css';

/**
 * Card lateral com fórmulas em tempo real.
 * Fórmula original em cima, cálculo aplicado embaixo.
 */
export default function CardFormulas({ tipo, dados }) {
  return (
    <div className="calc-formulas-card">
      <h3 className="calc-formulas-card-title">
        {tipo === 'simples' ? 'Simples Nacional' : 'Lucro Presumido'} — Fórmulas
      </h3>
      <div className="calc-formulas-body">
        {tipo === 'simples' && <ConteudoSimples dados={dados} />}
        {tipo === 'lucro' && <ConteudoLucro dados={dados} />}
      </div>
    </div>
  );
}

function ConteudoSimples({ dados }) {
  const rbt = dados?.rbt12Efetivo ?? 0;
  const rec = dados?.receitaMes ?? 0;
  const pct = dados?.aliquotaNominal != null ? (dados.aliquotaNominal * 100).toFixed(2) : '—';
  const aliq = dados?.aliquotaEfetiva != null ? (dados.aliquotaEfetiva * 100).toFixed(2) : '—';
  const parc = dados?.parcelaADeduzir ?? 0;
  const empresaInicio = dados?.rbt12Projetado != null;
  const temDados = dados && dados.anexoEfetivo;

  if (!temDados) {
    return (
      <p className="calc-formulas-placeholder">
        Selecione o anexo e preencha os campos para ver o cálculo em tempo real.
      </p>
    );
  }

  return (
    <div className="calc-formulas-list">
      <p className="calc-formulas-ref">Resolução CGSN 140/2018 | Lei 123/2006</p>

      {(empresaInicio || rbt > 0) && (
        <div className="calc-formulas-item">
          <div className="calc-formulas-original">RBT12 = Receita 12 meses (ou Receita mês × 12 se empresa nova)</div>
          <div className="calc-formulas-aplicada">
            {empresaInicio ? `${formatMoney(rec)} × 12 = ${formatMoney(rbt)}` : formatMoney(rbt)}
          </div>
        </div>
      )}

      {dados?.fatorR != null && (
        <div className="calc-formulas-item">
          <div className="calc-formulas-original">Fator R = FS12 ÷ RBT12 (Art. 26) — Se ≥ 28% → Anexo III</div>
          <div className="calc-formulas-aplicada">
            {formatMoney(dados.folha12Efetivo)} ÷ {formatMoney(rbt)} = {(dados.fatorR * 100).toFixed(1)}%
          </div>
        </div>
      )}

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">Alíquota efetiva = (RBT12 × % − parcela) ÷ RBT12</div>
        <div className="calc-formulas-aplicada">
          {rbt > 0
            ? `(${formatMoney(rbt)} × ${pct}% − ${formatMoney(parc)}) ÷ ${formatMoney(rbt)} = ${aliq}%`
            : `Alíquota nominal faixa 1 = ${pct}%`}
        </div>
      </div>

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">DAS = Receita do mês × Alíquota efetiva</div>
        <div className="calc-formulas-aplicada">
          {formatMoney(rec)} × {aliq}% = {formatMoney(dados?.das)}
        </div>
      </div>
    </div>
  );
}

function ConteudoLucro({ dados }) {
  const rec = dados?.receitaTrimestral ?? 0;
  const base = dados?.baseTrimestral ?? 0;
  const pctIrpj = ((dados?.pctIrpj ?? 0.32) * 100).toFixed(0);
  const pctCsll = ((dados?.pctCsll ?? 0.32) * 100).toFixed(0);
  const cumulativo = dados?.cumulativo !== false;
  const aliqPis = cumulativo ? '0,65%' : '1,65%';
  const aliqCofins = cumulativo ? '3%' : '7,6%';
  const limite = dados?.limiteBaseTrimestral ?? 0;
  const excedente = dados?.excedenteBase ?? 0;

  if (!dados || rec <= 0) {
    return (
      <p className="calc-formulas-placeholder">
        Preencha a receita dos meses para ver o cálculo em tempo real.
      </p>
    );
  }

  return (
    <div className="calc-formulas-list">
      <p className="calc-formulas-ref">Lei 9.249/95 | Apuração trimestral e mensal</p>

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">Receita trimestral = Mês 1 + Mês 2 + Mês 3</div>
        <div className="calc-formulas-aplicada">{formatMoney(rec)}</div>
      </div>

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">Base IRPJ = Receita × {pctIrpj}%</div>
        <div className="calc-formulas-aplicada">{formatMoney(rec)} × {pctIrpj}% = {formatMoney(base)}</div>
      </div>

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">IRPJ = Base × 15%</div>
        <div className="calc-formulas-aplicada">{formatMoney(base)} × 15% = {formatMoney(dados.irpjTrimestral)}</div>
      </div>

      {dados.adicionalIrpjTrimestral > 0 && (
        <div className="calc-formulas-item">
          <div className="calc-formulas-original">Adicional IRPJ = (Base − R$ 60.000 do trimestre) × 10%</div>
          <div className="calc-formulas-aplicada">({formatMoney(base)} − {formatMoney(limite)}) × 10% = {formatMoney(dados.adicionalIrpjTrimestral)}</div>
        </div>
      )}

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">CSLL = Receita × {pctCsll}% × 9%</div>
        <div className="calc-formulas-aplicada">{formatMoney(dados.csllTrimestral)}</div>
      </div>

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">PIS = Receita × {aliqPis}</div>
        <div className="calc-formulas-aplicada">{formatMoney(rec)} × {aliqPis} = {formatMoney(dados.pisTrimestral)}</div>
      </div>

      <div className="calc-formulas-item">
        <div className="calc-formulas-original">COFINS = Receita × {aliqCofins}</div>
        <div className="calc-formulas-aplicada">{formatMoney(rec)} × {aliqCofins} = {formatMoney(dados.cofinsTrimestral)}</div>
      </div>

      {dados.issTrimestral > 0 && (
        <div className="calc-formulas-item">
          <div className="calc-formulas-original">ISS = Receita × alíquota municipal</div>
          <div className="calc-formulas-aplicada">{formatMoney(dados.issTrimestral)}</div>
        </div>
      )}

      {dados.icmsTrimestral > 0 && (
        <div className="calc-formulas-item">
          <div className="calc-formulas-original">ICMS = Receita × alíquota estadual</div>
          <div className="calc-formulas-aplicada">{formatMoney(dados.icmsTrimestral)}</div>
        </div>
      )}

      <div className="calc-formulas-item calc-formulas-item--destaque">
        <div className="calc-formulas-original">Total = IRPJ + CSLL + PIS + COFINS + ISS + ICMS</div>
        <div className="calc-formulas-aplicada">{formatMoney(dados.totalTrimestral)}</div>
      </div>
    </div>
  );
}
