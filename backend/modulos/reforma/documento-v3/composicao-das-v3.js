/**
 * Partilha documental do DAS calculado no B1.
 *
 * Repartição por anexo e faixa do B1, preservando o DAS em centavos.
 * A segregação de ST chega pronta da situação atual e reduz somente o ICMS.
 */
'use strict';

const reparticao = require('../../../data/regimes/simples_nacional_reparticao.json');

const CHAVES = Object.freeze(['irpj', 'csll', 'cofins', 'pis', 'cpp', 'icms', 'iss', 'ipi']);

function repartirCentavos(totalCentavos, pesos = {}) {
  const total = Math.max(0, Math.trunc(Number(totalCentavos) || 0));
  const somaPesos = CHAVES.reduce((soma, chave) => soma + (Number(pesos[chave]) || 0), 0);
  if (!total || !somaPesos) return Object.freeze(Object.fromEntries(CHAVES.map((chave) => [chave, 0])));
  const linhas = CHAVES.map((chave, ordem) => {
    const exato = total * (Number(pesos[chave]) || 0) / somaPesos;
    return { chave, ordem, centavos: Math.floor(exato), resto: exato - Math.floor(exato) };
  });
  let faltam = total - linhas.reduce((soma, item) => soma + item.centavos, 0);
  linhas.sort((a, b) => b.resto - a.resto || a.ordem - b.ordem);
  for (let i = 0; i < faltam; i += 1) linhas[i % linhas.length].centavos += 1;
  linhas.sort((a, b) => a.ordem - b.ordem);
  return Object.freeze(Object.fromEntries(linhas.map((item) => [item.chave, item.centavos])));
}

function percentuaisParcela(parcela) {
  const tabela = reparticao.anexos[parcela.anexo];
  const linha = tabela?.find((item) => item.faixa === parcela.faixa);
  if (!linha) throw new Error(`DOCUMENTO_V3_B2_PARTILHA_AUSENTE: ${parcela.anexo}/${parcela.faixa}`);
  const pesos = Object.fromEntries(CHAVES.map((chave) => [chave, linha[chave] || 0]));
  const efetiva = parcela.percentualCalculo ?? (parcela.dasCentavos / parcela.valorCentavos * 100);
  const issLimitado = efetiva * pesos.iss / 100 > 5;
  if (issLimitado) {
    // Notas dos Anexos III/IV: ISS efetivo limitado a 5%; saldo federal
    // repartido pelos percentuais específicos da nota legal da quinta faixa.
    const federais = parcela.anexo === 'III'
      ? { irpj: 6.02, csll: 5.26, cofins: 19.28, pis: 4.18, cpp: 65.26 }
      : { irpj: 31.33, csll: 32, cofins: 30.13, pis: 6.54 };
    pesos.iss = 500 / efetiva;
    for (const [chave, percentual] of Object.entries(federais)) {
      pesos[chave] = (100 - pesos.iss) * percentual / 100;
    }
  }
  return Object.freeze({ percentuais: Object.freeze(pesos), issLimitado });
}

function decomporParcela(parcela) {
  const { percentuais, issLimitado } = percentuaisParcela(parcela);
  const valores = parcela.valoresTributosCentavos
    ? Object.freeze(Object.fromEntries(CHAVES.map((chave) => [
      chave, Math.trunc(Number(parcela.valoresTributosCentavos[chave]) || 0),
    ])))
    : repartirCentavos(parcela.dasCentavos, percentuais);
  const totalValores = CHAVES.reduce((soma, chave) => soma + valores[chave], 0);
  if (totalValores !== parcela.dasCentavos) {
    throw new Error(`DOCUMENTO_V3_B2_PARCELA_DIVERGENTE: ${totalValores} != ${parcela.dasCentavos}`);
  }
  return Object.freeze({
    anexo: parcela.anexo,
    familia: parcela.chave,
    label: parcela.label,
    receitaCentavos: parcela.valorCentavos,
    dasCentavos: parcela.dasCentavos,
    faixa: parcela.faixa,
    percentuais,
    issLimitado,
    cenario: !!parcela.cenario,
    dasAntesStCentavos: parcela.dasAntesStCentavos ?? parcela.dasCentavos,
    exclusaoIcmsStCentavos: parcela.exclusaoIcmsStCentavos || 0,
    receitaComStCentavos: parcela.receitaComStCentavos || 0,
    receitaNormalCentavos: parcela.receitaNormalCentavos ?? parcela.valorCentavos,
    receitaSemIdentificacaoCentavos: parcela.receitaSemIdentificacaoCentavos || 0,
    valores,
  });
}

function somarComposicoes(parcelas) {
  const valores = Object.fromEntries(CHAVES.map((chave) => [chave, 0]));
  for (const parcela of parcelas) {
    for (const chave of CHAVES) valores[chave] += parcela.valores[chave];
  }
  return Object.freeze(valores);
}

function montarComposicaoDas(situacaoAtual) {
  if (!situacaoAtual?.calculavel) {
    return Object.freeze({ calculavel: false, motivo: situacaoAtual?.motivo || 'DAS indisponível',
      items: Object.freeze([]), guias: Object.freeze([]) });
  }
  const cenarios = situacaoAtual.cenarios || [];
  const mapa = new Map();
  const guias = cenarios.map((cenario) => {
    const parcelas = cenario.parcelas.map(decomporParcela);
    parcelas.forEach((parcela) => mapa.set(`${parcela.familia}|${parcela.anexo}`, parcela));
    const valores = somarComposicoes(parcelas);
    const totalCentavos = CHAVES.reduce((soma, chave) => soma + valores[chave], 0);
    if (totalCentavos !== cenario.dasMesCentavos) throw new Error('DOCUMENTO_V3_B2_TOTAL_DIVERGENTE');
    return Object.freeze({ anexosLabel: cenario.anexosLabel, parcelas: Object.freeze(parcelas),
      receitaCentavos: parcelas.reduce((soma, p) => soma + p.receitaCentavos, 0),
      dasCentavos: cenario.dasMesCentavos,
      dasAntesStCentavos: cenario.dasAntesStCentavos ?? cenario.dasMesCentavos,
      exclusaoIcmsStCentavos: cenario.exclusaoIcmsStCentavos || 0,
      valores });
  });
  return Object.freeze({
    calculavel: true,
    competencia: situacaoAtual.competencia,
    multiCenario: !!situacaoAtual.multiCenario,
    precisao: 'reparticao_anexo_faixa',
    fonte: reparticao.fonte,
    segregacaoIcms: situacaoAtual.segregacaoIcms || null,
    items: Object.freeze([...mapa.values()]),
    guias: Object.freeze(guias),
  });
}

module.exports = {
  CHAVES, repartirCentavos, percentuaisParcela, decomporParcela, montarComposicaoDas,
};
