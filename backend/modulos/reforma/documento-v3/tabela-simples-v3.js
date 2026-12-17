/**
 * Faixas do Simples usadas pelo B3.
 *
 * O anexo, a faixa atual, a alíquota efetiva e o DAS vêm das mesmas parcelas
 * fechadas no B1. A tabela apenas acrescenta a grade oficial já carregada na
 * base legal local; não recalcula nem escolhe cenário.
 */
'use strict';

const tabelaSimples = require('../../../data/regimes/simples_nacional_tabela.json');

function brNumero(valor) {
  return Number(String(valor == null ? '' : valor)
    .replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
}

function faixaAte(valor) {
  const numero = brNumero(valor);
  if (numero >= 1000000) return `R$ ${(numero / 1000000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (numero >= 1000) return `R$ ${Math.round(numero / 1000)} mil`;
  return `R$ ${numero.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function montarTabelasSimples(situacaoAtual) {
  if (!situacaoAtual?.calculavel) {
    return Object.freeze({ calculavel: false, motivo: situacaoAtual?.motivo || 'faixa indisponível',
      tabelas: Object.freeze([]) });
  }
  const mapa = new Map();
  for (const cenario of situacaoAtual.cenarios || []) {
    for (const parcela of cenario.parcelas || []) {
      mapa.set(`${parcela.chave}|${parcela.anexo}`, parcela);
    }
  }
  const tabelas = [...mapa.values()].map((parcela) => {
    const anexo = (tabelaSimples.anexos || []).find((item) => item.anexo === parcela.anexo);
    if (!anexo) throw new Error(`DOCUMENTO_V3_B3_TABELA_AUSENTE: ${parcela.anexo}`);
    const faixas = (anexo.faixas || []).map((faixa) => Object.freeze({
      faixa: faixa.faixa,
      ate: faixaAte(faixa.receita_bruta_12_meses_ate),
      aliquotaNominal: brNumero(faixa.aliquota_nominal),
      deducaoCentavos: Math.round(brNumero(faixa.valor_deduzir) * 100),
      atual: faixa.faixa === parcela.faixa,
    }));
    if (!faixas.some((faixa) => faixa.atual)) throw new Error(`DOCUMENTO_V3_B3_FAIXA_AUSENTE: ${parcela.anexo}`);
    return Object.freeze({
      anexo: parcela.anexo,
      nome: anexo.nome || '',
      familia: parcela.chave,
      cenario: !!parcela.cenario,
      faixaAtual: parcela.faixa,
      aliquotaEfetiva: parcela.percentual,
      receitaCentavos: parcela.valorCentavos,
      dasCentavos: parcela.dasCentavos,
      faixas: Object.freeze(faixas),
    });
  });
  return Object.freeze({
    calculavel: true,
    competencia: situacaoAtual.competencia,
    rbt12Centavos: situacaoAtual.faturamento12mCentavos,
    multiCenario: !!situacaoAtual.multiCenario,
    fonte: tabelaSimples.fonte,
    fonteUrl: tabelaSimples.fonte_url,
    tabelas: Object.freeze(tabelas),
  });
}

module.exports = { brNumero, faixaAte, montarTabelasSimples };
