/**
 * Resumo “Como você está hoje” — base mensal + DAS/alíquota leves.
 * Sem montarDados do monólito.
 *
 * Card DAS: com mercadoria + cenários de serviço → totais da guia (I+III · I+V).
 * Só cenários de serviço (III×IV) → alternativas sem somar.
 */
'use strict';

const reformaReceita = require('../reforma-receita.service');
const reformaAnexoCfop = require('../reforma-anexo-cfop.service');
const { montarTotaisGuia } = require('./composicao-das-v2');

/**
 * @param {{
 *   empresa: object,
 *   faturamento: object|null,
 *   competenciaReferencia?: string|null,
 *   anexoRelatorio?: string|string[]|null,
 * }} p
 */
function carregarResumoHoje(p = {}) {
  const empresa = p.empresa || {};
  const fat = p.faturamento;
  const anexosCadastro = Array.isArray(empresa.anexos) ? empresa.anexos.slice() : [];
  const rbt12 = reformaReceita.round2(Number(fat?.faturamento12m) || 0);

  if (!fat || !Array.isArray(fat.meses) || !fat.meses.length) {
    return {
      faturamentoMes: 0,
      faturamento12m: rbt12,
      bases: [],
      notasSemFat: [],
      competencia: null,
      labelFatMes: 'sem faturamento',
      anexo: anexosCadastro[0] || null,
      anexos: anexosCadastro,
      aliquotaEfetiva: 0,
      faixa: null,
      dasMes: 0,
      detalheAnexos: [],
      multiCenario: false,
      segregacaoOk: true,
      totaisGuia: [],
      aliqValor: '—',
      aliqSub: 'sem base',
      dasValor: '—',
      dasLabel: '—',
    };
  }

  const override = String(p.competenciaReferencia || '').replace(/\D/g, '');
  const refMes = reformaReceita.escolherCompetenciaReferencia({
    rbt12Detalhe: {
      meses: fat.meses,
      temSplitTipo: fat.temSplitTipo,
      totalServico: fat.totalServico,
      totalComercio: fat.totalComercio,
    },
    anexosCadastro,
    competenciaOverride: /^\d{6}$/.test(override) ? override : null,
  });

  const anexosRelatorio = reformaAnexoCfop.parseAnexosRelatorio(p.anexoRelatorio);
  const dasCalc = reformaAnexoCfop.calcularDasPorTipoDocumento({
    rbt12,
    faturamentoMes: refMes.faturamentoMes,
    anexosCadastro: anexosCadastro.length ? anexosCadastro : ['III'],
    porFamilia: refMes.porFamilia || { I: 0, II: 0, servico: 0 },
    anexosRelatorio: anexosRelatorio?.length ? anexosRelatorio : null,
  });

  const anexos = dasCalc.anexos?.length ? dasCalc.anexos : anexosCadastro;
  const anexo = dasCalc.anexoPrincipal || anexos[0] || null;
  const multi = !!dasCalc.multiCenario;
  const ok = dasCalc.segregacaoOk !== false;
  const detalhe = Array.isArray(dasCalc.detalheAnexos) ? dasCalc.detalheAnexos : [];
  const cenarios = detalhe.filter((d) => d.cenario);
  const totaisGuia = montarTotaisGuia(detalhe, { multiCenario: multi });
  const fPct = (n) => `${String(Number(n) || 0).replace('.', ',')}%`;
  const fBRL2 = (n) => (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  let aliqValor;
  let dasValor;
  let dasLabel;
  if (totaisGuia.length && multi) {
    // Guia = mercadoria + um cenário (I+III · I+V)
    aliqValor = cenarios.map((c) => `${c.anexo} ${fPct(c.aliquotaEfetiva)}`).join(' · ');
    dasValor = totaisGuia.map((t) => `${t.anexosLabel} ${fBRL2(t.dasMesTotal)}`).join(' · ');
    dasLabel = 'total da guia por cenário';
  } else if (multi && cenarios.length) {
    // Só serviço em dúvida (III×IV) — não junta
    aliqValor = cenarios.map((c) => `${c.anexo} ${fPct(c.aliquotaEfetiva)}`).join(' · ');
    dasValor = cenarios.map((c) => `${c.anexo} ${fBRL2(c.das)}`).join(' · ');
    dasLabel = 'cenários (Fator R)';
  } else if (!ok) {
    aliqValor = '—';
    dasValor = '—';
    dasLabel = 'a definir (ver alerta)';
  } else if (totaisGuia.length === 1 && totaisGuia[0].guiaBlend) {
    aliqValor = fPct(dasCalc.aliquotaEfetiva);
    dasValor = fBRL2(totaisGuia[0].dasMesTotal);
    dasLabel = `guia única (${totaisGuia[0].anexosLabel})`;
  } else {
    aliqValor = fPct(dasCalc.aliquotaEfetiva);
    dasValor = fBRL2(dasCalc.dasMes);
    dasLabel = 'guia única';
  }

  const aliqSub = multi
    ? `Anexos ${(anexos || []).join(' e ')} — cenários`
    : (!ok
      ? `Anexos ${(anexos || []).join(' + ')} — sem segregação`
      : `Anexo ${anexo || '—'}${dasCalc.faixa ? ` · ${dasCalc.faixa}ª faixa` : ''}${(anexos || []).length > 1 ? ' (blend)' : ''}`);

  return {
    faturamentoMes: reformaReceita.round2(Number(refMes.faturamentoMes) || 0),
    faturamento12m: rbt12,
    bases: refMes.bases || [],
    notasSemFat: refMes.notasSemFat || [],
    competencia: refMes.competencia || fat.pa || null,
    labelFatMes: refMes.labelFatMes || '',
    anexo,
    anexos,
    aliquotaEfetiva: dasCalc.aliquotaEfetiva || 0,
    faixa: dasCalc.faixa || null,
    dasMes: dasCalc.dasMes || 0,
    detalheAnexos: detalhe,
    multiCenario: multi,
    segregacaoOk: ok,
    totaisGuia,
    notaCenarios: dasCalc.notaCenarios || null,
    aliqValor,
    aliqSub,
    dasValor,
    dasLabel,
  };
}

module.exports = { carregarResumoHoje };
