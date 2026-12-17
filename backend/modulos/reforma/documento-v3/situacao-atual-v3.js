/**
 * Fotografia tributária atual do B1.
 *
 * Receita vem somente do RBT12 documental da camada fiscal V3. A tabela de
 * faixas é a base legal compartilhada da LC 123; nenhum cálculo ou resumo da
 * 2.001 entra aqui. Anexo ambíguo, receita não classificada e regime sem DAS
 * permanecem pendência explícita.
 */
'use strict';

const tabelaSimples = require('../../../data/regimes/simples_nacional_tabela.json');
const { CHAVES, repartirCentavos, percentuaisParcela } = require('./composicao-das-v3');

const ORDEM_ANEXOS = Object.freeze(['I', 'II', 'III', 'IV', 'V']);

function round2(valor) {
  return Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
}

function brNumero(valor) {
  return Number(String(valor == null ? '' : valor)
    .replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
}

function aliquotaEfetiva(rbt12Centavos, anexo) {
  const receita = Number(rbt12Centavos) / 100;
  const tabela = (tabelaSimples.anexos || []).find((item) => item.anexo === anexo);
  if (!(receita > 0) || !tabela) return null;
  const faixa = tabela.faixas.find((item) => receita >= brNumero(item.receita_bruta_12_meses_de)
    && receita <= brNumero(item.receita_bruta_12_meses_ate)) || tabela.faixas.at(-1);
  if (!faixa) return null;
  const nominal = brNumero(faixa.aliquota_nominal) / 100;
  const deducao = brNumero(faixa.valor_deduzir);
  const percentualCalculo = Math.max(0, ((receita * nominal - deducao) / receita) * 100);
  return Object.freeze({
    anexo,
    faixa: faixa.faixa,
    percentual: round2(percentualCalculo),
    percentualCalculo,
  });
}

function textoRegime(empresaOuRegime) {
  if (empresaOuRegime == null) return '';
  if (typeof empresaOuRegime === 'string') return empresaOuRegime;
  return String(empresaOuRegime.regime
    || empresaOuRegime.regimeLabel
    || empresaOuRegime.raw?.regime_tributario
    || '');
}

function ehSimples(regime) {
  const normalizado = String(regime || '').toLowerCase();
  return normalizado.includes('simples') && !normalizado.includes('mei');
}

/** Família documental do cadastro: decide quais capítulos entram no estudo. */
function familiaRegime(empresaOuRegime) {
  const normalizado = textoRegime(empresaOuRegime).toLowerCase();
  if (normalizado.includes('mei')) return 'mei';
  if (normalizado.includes('simples')) return 'simples';
  if (normalizado.includes('presumido')) return 'lucro_presumido';
  if (normalizado.includes('real')) return 'lucro_real';
  return 'outro';
}

function candidatos(anexos, familia) {
  const permitidos = familia === 'comercio' ? new Set(['I', 'II']) : new Set(['III', 'IV', 'V']);
  return (anexos || []).filter((anexo) => permitidos.has(anexo));
}

function pendencia(motivo, dados) {
  return Object.freeze({
    ...dados,
    calculavel: false,
    aliquotaEfetiva: null,
    dasMesCentavos: null,
    parcelas: Object.freeze([]),
    motivo,
  });
}

function montarSituacaoAtual({ rbt12, mesAtual = null, empresa, segregacaoIcms = null } = {}) {
  if (!rbt12 || !Array.isArray(rbt12.meses) || rbt12.meses.length !== 12) {
    throw new Error('DOCUMENTO_V3_SITUACAO_RBT12_AUSENTE');
  }
  // O PA não pertence ao RBT12 do PGDAS. A receita do mês vem em contrato separado.
  // O fallback mantém compatibilidade com pacotes/testes antigos já persistidos.
  const mes = mesAtual || rbt12.meses.find((item) =>
    String(item.competencia) === String(rbt12.pa));
  if (!mes) throw new Error('DOCUMENTO_V3_SITUACAO_MES_AUSENTE');
  const base = {
    competencia: String(mes.competencia),
    faturamentoMesCentavos: mes.totalCentavos,
    faturamento12mCentavos: rbt12.totalCentavos,
    documentosSemValor: rbt12.documentosSemValor,
    anexos: Object.freeze([...(empresa?.anexos || [])].sort(
      (a, b) => ORDEM_ANEXOS.indexOf(a) - ORDEM_ANEXOS.indexOf(b))),
    bases: Object.freeze([]),
    cenarios: Object.freeze([]),
    segregacaoIcms,
  };
  const regime = String(empresa?.regime || '').toLowerCase();
  if (regime.includes('mei')) return pendencia('MEI — DAS fixo não carregado nesta camada', base);
  if (!ehSimples(regime)) return pendencia('DAS não se aplica ao regime cadastrado', base);
  if (mes.totalCentavos <= 0) return pendencia('competência sem faturamento documental', base);
  if (mes.outrosCentavos > 0) return pendencia('há receita sem família fiscal definida', base);
  if (segregacaoIcms
      && Number(segregacaoIcms.totalComercioCentavos) !== Number(mes.comercioCentavos)) {
    throw new Error(`DOCUMENTO_V3_ST_NAO_CONSERVA_COMERCIO: ${segregacaoIcms.totalComercioCentavos} != ${mes.comercioCentavos}`);
  }

  const familias = [
    { chave: 'comercio', label: 'Comércio', valorCentavos: mes.comercioCentavos },
    { chave: 'servico', label: 'Serviço', valorCentavos: mes.servicoCentavos },
  ].filter((item) => item.valorCentavos > 0);
  const bases = [];
  let combinacoes = [[]];
  for (const familia of familias) {
    const opcoes = candidatos(base.anexos, familia.chave);
    if (!opcoes.length) return pendencia(`${familia.label}: sem Anexo confirmado`, base);
    bases.push(Object.freeze({ ...familia, anexos: Object.freeze(opcoes) }));
    const alternativas = opcoes.map((anexo) => {
      const taxa = aliquotaEfetiva(rbt12.totalCentavos, anexo);
      if (!taxa) return null;
      const receitaComStCentavos = familia.chave === 'comercio'
        ? Math.max(0, Number(segregacaoIcms?.comStCentavos) || 0) : 0;
      const receitaNormalCentavos = familia.chave === 'comercio'
        ? Number(segregacaoIcms?.normalCentavos ?? familia.valorCentavos)
        : familia.valorCentavos;
      const dasAntesStCentavos = Math.round(
        familia.valorCentavos * taxa.percentualCalculo / 100
      );
      const { percentuais } = percentuaisParcela({
        anexo, faixa: taxa.faixa, valorCentavos: familia.valorCentavos,
        dasCentavos: dasAntesStCentavos, percentualCalculo: taxa.percentualCalculo,
      });
      const valoresAntesSt = repartirCentavos(dasAntesStCentavos, percentuais);
      // PGDAS arredonda seção com ST e seção sem ST em separado.
      const dasAposStCentavos = receitaComStCentavos
        ? Math.round(receitaNormalCentavos * taxa.percentualCalculo / 100)
          + Math.round(
            receitaComStCentavos * taxa.percentualCalculo / 100
            * (100 - (percentuais.icms || 0)) / 100
          )
        : dasAntesStCentavos;
      const exclusaoCalculada = dasAntesStCentavos - dasAposStCentavos;
      const exclusaoIcmsStCentavos = Math.min(
        valoresAntesSt.icms, Math.max(0, exclusaoCalculada)
      );
      const valoresTributosCentavos = Object.freeze({
        ...valoresAntesSt,
        icms: valoresAntesSt.icms - exclusaoIcmsStCentavos,
      });
      const dasCentavos = CHAVES.reduce(
        (soma, chave) => soma + valoresTributosCentavos[chave], 0
      );
      return Object.freeze({
        ...familia, ...taxa, dasCentavos, dasAntesStCentavos,
        exclusaoIcmsStCentavos, valoresTributosCentavos,
        receitaComStCentavos,
        receitaNormalCentavos,
        receitaSemIdentificacaoCentavos: familia.chave === 'comercio'
          ? Number(segregacaoIcms?.semIdentificacaoCentavos) || 0 : 0,
        cenario: opcoes.length > 1,
      });
    });
    if (alternativas.some((item) => !item)) return pendencia(`${familia.label}: faixa de Anexo ausente`, base);
    combinacoes = combinacoes.flatMap((existentes) =>
      alternativas.map((alternativa) => [...existentes, alternativa]));
  }
  const cenarios = combinacoes.map((parcelas) => {
    const dasMesCentavos = parcelas.reduce((total, item) => total + item.dasCentavos, 0);
    const dasAntesStCentavos = parcelas.reduce(
      (total, item) => total + item.dasAntesStCentavos, 0
    );
    const exclusaoIcmsStCentavos = parcelas.reduce(
      (total, item) => total + item.exclusaoIcmsStCentavos, 0
    );
    return Object.freeze({ anexosLabel: parcelas.map((item) => item.anexo).join('+'),
      parcelas: Object.freeze(parcelas), dasMesCentavos, dasAntesStCentavos,
      exclusaoIcmsStCentavos,
      aliquotaEfetiva: round2((dasAntesStCentavos / mes.totalCentavos) * 100),
      aliquotaAposSegregacao: round2((dasMesCentavos / mes.totalCentavos) * 100) });
  });
  if (cenarios.length > 1) {
    return Object.freeze({ ...base, bases: Object.freeze(bases), calculavel: true,
      multiCenario: true, aliquotaEfetiva: null, dasMesCentavos: null,
      parcelas: Object.freeze([]), cenarios: Object.freeze(cenarios), motivo: null });
  }
  const unico = cenarios[0];
  return Object.freeze({
    ...base,
    bases: Object.freeze(bases),
    calculavel: true,
    multiCenario: false,
    aliquotaEfetiva: unico.aliquotaEfetiva,
    aliquotaAposSegregacao: unico.aliquotaAposSegregacao,
    dasMesCentavos: unico.dasMesCentavos,
    dasAntesStCentavos: unico.dasAntesStCentavos,
    exclusaoIcmsStCentavos: unico.exclusaoIcmsStCentavos,
    parcelas: unico.parcelas,
    cenarios: Object.freeze(cenarios),
    motivo: null,
  });
}

module.exports = { montarSituacaoAtual, aliquotaEfetiva, ehSimples, familiaRegime, textoRegime };
