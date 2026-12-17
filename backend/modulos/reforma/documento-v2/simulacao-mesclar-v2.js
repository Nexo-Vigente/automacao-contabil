/**
 * Soma anos de várias simulações (aglutinado).
 * R$ = soma. Alíquotas híbridas = média ponderada pela receita (efetiva do mix).
 */
'use strict';

const reformaReceita = require('../reforma-receita.service');
const { fundirLabelIcmsIss } = require('../reforma-simulacao.service');

function round2(n) {
  return reformaReceita.round2(Number(n) || 0);
}

function pesoSim(sim) {
  const w = Number(sim._peso);
  if (Number.isFinite(w) && w > 0) return w;
  const rec = Number(sim.receitaMes);
  if (Number.isFinite(rec) && rec > 0) return rec;
  return 1;
}

function mesclarAnos(sims) {
  if (!sims.length) return [];
  const ref = sims[0].anos || [];
  return ref.map((a, idx) => {
    let custoNormal = 0;
    let custoHibridoAbsorve = 0;
    let hibridoOk = false;
    let pesoCbs = 0;
    let pesoIbs = 0;
    let pesoTot = 0;
    let pesoSobra = 0;
    let pesoSobraRenda = 0;
    let pesoSobraIcmsIss = 0;
    let pesoSobraIpi = 0;
    let wCbs = 0;
    let wIbs = 0;
    let wTot = 0;
    let wSobra = 0;
    let wSobraRenda = 0;
    let wSobraIcmsIss = 0;
    let wSobraIpi = 0;
    const labelsIcmsIss = [];
    for (const sim of sims) {
      const row = (sim.anos || [])[idx];
      if (!row) continue;
      const w = pesoSim(sim);
      custoNormal += Number(row.custoNormal) || 0;
      if (row.hibridoDisponivel) {
        hibridoOk = true;
        custoHibridoAbsorve += Number(row.custoHibridoAbsorve) || 0;
      }
      if (row.cbsRatePct != null) { pesoCbs += w * Number(row.cbsRatePct); wCbs += w; }
      if (row.ibsRatePct != null) { pesoIbs += w * Number(row.ibsRatePct); wIbs += w; }
      if (row.ibsCbsRatePct != null) { pesoTot += w * Number(row.ibsCbsRatePct); wTot += w; }
      if (row.dasSobraRatePct != null) { pesoSobra += w * Number(row.dasSobraRatePct); wSobra += w; }
      if (row.dasSobraRendaRatePct != null) {
        pesoSobraRenda += w * Number(row.dasSobraRendaRatePct);
        wSobraRenda += w;
      }
      if (row.dasSobraIcmsIssRatePct != null) {
        pesoSobraIcmsIss += w * Number(row.dasSobraIcmsIssRatePct);
        wSobraIcmsIss += w;
      }
      if (row.dasSobraIpiRatePct != null) {
        pesoSobraIpi += w * Number(row.dasSobraIpiRatePct);
        wSobraIpi += w;
      }
      if (row.dasSobraIcmsIssLabel) labelsIcmsIss.push(row.dasSobraIcmsIssLabel);
    }
    return {
      ...a,
      custoNormal: round2(custoNormal),
      custoHibridoAbsorve: hibridoOk ? round2(custoHibridoAbsorve) : null,
      hibridoDisponivel: hibridoOk,
      cbsRatePct: wCbs ? round2(pesoCbs / wCbs) : null,
      ibsRatePct: wIbs ? round2(pesoIbs / wIbs) : null,
      ibsCbsRatePct: wTot ? round2(pesoTot / wTot) : null,
      dasSobraRatePct: wSobra ? round2(pesoSobra / wSobra) : null,
      dasSobraRendaRatePct: wSobraRenda ? round2(pesoSobraRenda / wSobraRenda) : null,
      dasSobraIcmsIssRatePct: wSobraIcmsIss ? round2(pesoSobraIcmsIss / wSobraIcmsIss) : null,
      dasSobraIpiRatePct: wSobraIpi ? round2(pesoSobraIpi / wSobraIpi) : null,
      dasSobraIcmsIssLabel: fundirLabelIcmsIss(labelsIcmsIss),
      aliqHibridoEfetivaMix: true,
    };
  });
}

module.exports = { mesclarAnos };
