/**
 * Cálculo Lucro Presumido.
 *
 * IRPJ e CSLL: apuração TRIMESTRAL. Base = receita acumulada × percentual.
 * Adicional IRPJ 10%: incide sobre base presumida que exceder R$ 20.000 × 3 meses do trimestre
 * (Lei 9.249/95 — limite de R$ 60.000 por período trimestral).
 *
 * PIS, COFINS, ISS, ICMS: apuração MENSAL.
 */
export const PRESETS_LUCRO_PRESUMIDO = {
  servicos: { pctIrpj: 0.32, pctCsll: 0.32 },
  comercio: { pctIrpj: 0.08, pctCsll: 0.12 },
  industria: { pctIrpj: 0.08, pctCsll: 0.12 },
  transporte_cargas: { pctIrpj: 0.08, pctCsll: 0.12 },
  transporte_passageiros: { pctIrpj: 0.16, pctCsll: 0.12 },
};

const LIMITE_BASE_POR_MES = 20000;
const MESES_TRIMESTRE = 3;

export function calcLucroPresumido({ receitaMes1, receitaMes2, receitaMes3, pctIrpj, pctCsll, aliquotaIss = 0, aliquotaIcms = 0, cumulativo = true }) {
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
  const iss1 = r1 * (aliquotaIss || 0);
  const iss2 = r2 * (aliquotaIss || 0);
  const iss3 = r3 * (aliquotaIss || 0);
  const icms1 = r1 * (aliquotaIcms || 0);
  const icms2 = r2 * (aliquotaIcms || 0);
  const icms3 = r3 * (aliquotaIcms || 0);

  const pisTrimestral = pis1 + pis2 + pis3;
  const cofinsTrimestral = cofins1 + cofins2 + cofins3;
  const issTrimestral = iss1 + iss2 + iss3;
  const icmsTrimestral = icms1 + icms2 + icms3;

  const totalTrimestral = irpjTrimestral + adicionalIrpjTrimestral + csllTrimestral + pisTrimestral + cofinsTrimestral + issTrimestral + icmsTrimestral;
  const receitaMediaMensal = mesesComReceita > 0 ? receitaTrimestral / mesesComReceita : 0;
  const totalMensalMedio = mesesComReceita > 0 ? totalTrimestral / mesesComReceita : 0;

  return {
    receitaTrimestral,
    baseTrimestral,
    irpjTrimestral,
    adicionalIrpjTrimestral,
    csllTrimestral,
    pisTrimestral,
    cofinsTrimestral,
    issTrimestral,
    icmsTrimestral,
    totalTrimestral,
    receitaMediaMensal,
    pisMensalMedio: mesesComReceita > 0 ? pisTrimestral / mesesComReceita : 0,
    cofinsMensalMedio: mesesComReceita > 0 ? cofinsTrimestral / mesesComReceita : 0,
    issMensalMedio: mesesComReceita > 0 ? issTrimestral / mesesComReceita : 0,
    icmsMensalMedio: mesesComReceita > 0 ? icmsTrimestral / mesesComReceita : 0,
    totalMensalMedio,
    mesesComReceita,
    temAdicional: baseTrimestral > limiteBaseTrimestral,
    excedenteBase: Math.max(0, baseTrimestral - limiteBaseTrimestral),
    limiteBaseTrimestral,
  };
}
