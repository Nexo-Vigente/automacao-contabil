/**
 * Cálculo Lucro Presumido (backend).
 * IRPJ/CSLL trimestral; PIS/COFINS mensal.
 * Adicional IRPJ 10%: base presumida que exceder R$ 20.000 × 3 meses do trimestre (Lei 9.249/95).
 */
const PRESETS_LUCRO_PRESUMIDO = {
  servicos: { pctIrpj: 0.32, pctCsll: 0.32 },
  comercio: { pctIrpj: 0.08, pctCsll: 0.12 },
  industria: { pctIrpj: 0.08, pctCsll: 0.12 },
  transporte_cargas: { pctIrpj: 0.08, pctCsll: 0.12 },
  transporte_passageiros: { pctIrpj: 0.16, pctCsll: 0.12 },
};

const LIMITE_BASE_POR_MES = 20000;
const MESES_TRIMESTRE = 3;

function calcLucroPresumido({
  receitaMes1,
  receitaMes2,
  receitaMes3,
  pctIrpj,
  pctCsll,
  aliquotaIss = 0,
  aliquotaIcms = 0,
  cumulativo = true,
}) {
  const r1 = Number(receitaMes1) || 0;
  const r2 = Number(receitaMes2) || 0;
  const r3 = Number(receitaMes3) || 0;
  const receitaTrimestral = r1 + r2 + r3;
  if (receitaTrimestral <= 0) return null;

  const mesesComReceita = [r1, r2, r3].filter((r) => r > 0).length;
  const limiteBaseTrimestral = LIMITE_BASE_POR_MES * MESES_TRIMESTRE;

  const baseTrimestral = receitaTrimestral * (pctIrpj || 0.32);
  const irpjTrimestral = baseTrimestral * 0.15;
  const adicionalIrpjTrimestral = Math.max(0, baseTrimestral - limiteBaseTrimestral) * 0.1;

  const baseCsllTrimestral = receitaTrimestral * (pctCsll || 0.32);
  const csllTrimestral = baseCsllTrimestral * 0.09;

  const aliquotaPis = cumulativo ? 0.0065 : 0.0165;
  const aliquotaCofins = cumulativo ? 0.03 : 0.076;
  const pis1 = r1 * aliquotaPis;
  const pis2 = r2 * aliquotaPis;
  const pis3 = r3 * aliquotaPis;
  const cofins1 = r1 * aliquotaCofins;
  const cofins2 = r2 * aliquotaCofins;
  const cofins3 = r3 * aliquotaCofins;

  const pisTrimestral = pis1 + pis2 + pis3;
  const cofinsTrimestral = cofins1 + cofins2 + cofins3;

  const totalTrimestral =
    irpjTrimestral +
    adicionalIrpjTrimestral +
    csllTrimestral +
    pisTrimestral +
    cofinsTrimestral;

  return {
    receitaTrimestral,
    receitas: { mes1: r1, mes2: r2, mes3: r3 },
    baseTrimestral,
    irpjTrimestral,
    adicionalIrpjTrimestral,
    irpjTotalTrimestral: irpjTrimestral + adicionalIrpjTrimestral,
    baseCsllTrimestral,
    csllTrimestral,
    pis: { mes1: pis1, mes2: pis2, mes3: pis3, trimestral: pisTrimestral },
    cofins: { mes1: cofins1, mes2: cofins2, mes3: cofins3, trimestral: cofinsTrimestral },
    aliquotaPis,
    aliquotaCofins,
    totalTrimestral,
    mesesComReceita,
    temAdicional: baseTrimestral > limiteBaseTrimestral,
    excedenteBase: Math.max(0, baseTrimestral - limiteBaseTrimestral),
    limiteBaseTrimestral,
    pctIrpj: pctIrpj || 0.32,
    pctCsll: pctCsll || 0.32,
    cumulativo,
  };
}

function mesesDoTrimestre(trimestre) {
  const t = Number(trimestre);
  if (t < 1 || t > 4) return [];
  return [(t - 1) * 3 + 1, (t - 1) * 3 + 2, (t - 1) * 3 + 3];
}

function trimestreDoMes(mes) {
  return Math.ceil(Number(mes) / 3);
}

function indiceMesNoTrimestre(mes) {
  const m = Number(mes);
  return ((m - 1) % 3) + 1;
}

function isFechamentoTrimestre(mes) {
  return Number(mes) % 3 === 0;
}

module.exports = {
  PRESETS_LUCRO_PRESUMIDO,
  calcLucroPresumido,
  mesesDoTrimestre,
  trimestreDoMes,
  indiceMesNoTrimestre,
  isFechamentoTrimestre,
};
