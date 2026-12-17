'use strict';

const cfopTabela = require('../reforma-cfop-tabela.service');

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function naturezaSufixo(cfop) {
  const sufixo = cfopTabela.sufixoCfop(cfop);
  return sufixo ? cfopTabela.CFOP_SUFIXO_NATUREZA[Number(sufixo)] || null : null;
}

/**
 * Classifica o efeito fiscal do item sem decidir redutor da LC 214.
 *
 * CFOP responde natureza/fluxo. NCM, NBS e código de serviço continuam sendo
 * evidências do tratamento jurídico e não são substituídos por esta classificação.
 */
function classificarNaturezaOperacao({ sentido, tipo, cfop, totalDocumentoCentavos } = {}) {
  const fluxo = String(sentido || 'indeterminado');
  const codigo = digitos(cfop) || null;
  const total = Number(totalDocumentoCentavos);

  if (Number.isSafeInteger(total) && total < 0) {
    return Object.freeze({
      natureza: 'devolucao_venda', efeitoReceita: 'subtrai', efeitoCredito: 'inelegivel',
      cfop: codigo, regra: 'valor_receita_negativo', confianca: 'alta',
    });
  }

  if (fluxo === 'saida') {
    if (!codigo) {
      const servico = tipo === 'nfse';
      return Object.freeze({
        natureza: servico ? 'servico' : 'outra_saida',
        efeitoReceita: 'soma', efeitoCredito: 'nao_aplicavel', cfop: null,
        regra: servico ? 'documento_nfse' : 'cfop_ausente',
        confianca: servico ? 'alta' : 'baixa',
      });
    }
    if (cfopTabela.isCfopDevolucaoVenda(codigo)) {
      return Object.freeze({
        natureza: 'devolucao_venda', efeitoReceita: 'subtrai', efeitoCredito: 'inelegivel',
        cfop: codigo, regra: 'cfop_devolucao_venda', confianca: 'alta',
      });
    }
    const natureza = cfopTabela.naturezaCfop(codigo);
    if (natureza === 'nao_receita') {
      return Object.freeze({
        natureza: 'operacao_neutra', efeitoReceita: 'neutro', efeitoCredito: 'nao_aplicavel',
        cfop: codigo, regra: cfopTabela.rotuloCfop(codigo), confianca: 'alta',
      });
    }
    if (natureza === 'I' || natureza === 'II' || natureza === 'servico') {
      return Object.freeze({
        natureza: natureza === 'servico' ? 'servico' : 'venda',
        efeitoReceita: 'soma', efeitoCredito: 'nao_aplicavel', cfop: codigo,
        familiaCfop: natureza, regra: 'tabela_cfop_canonica', confianca: 'alta',
      });
    }
    return Object.freeze({
      natureza: 'outra_saida', efeitoReceita: 'soma', efeitoCredito: 'nao_aplicavel',
      cfop: codigo, regra: cfopTabela.motivoCfopSemFamilia(codigo) || 'cfop_fora_do_mapa',
      confianca: 'baixa', pendente: true,
    });
  }

  if (fluxo === 'entrada') {
    if (!codigo) {
      return Object.freeze({
        natureza: tipo === 'nfse' ? 'servico_tomado' : 'compra',
        efeitoReceita: 'nao_aplicavel', efeitoCredito: 'condicionado', cfop: null,
        regra: tipo === 'nfse' ? 'documento_nfse_tomado' : 'cfop_ausente',
        confianca: tipo === 'nfse' ? 'media' : 'baixa', pendente: true,
      });
    }
    if (cfopTabela.isCfopDevolucaoVenda(codigo)) {
      return Object.freeze({
        natureza: 'devolucao_venda', efeitoReceita: 'subtrai', efeitoCredito: 'inelegivel',
        cfop: codigo, regra: 'cfop_devolucao_venda', confianca: 'alta',
      });
    }
    const natureza = naturezaSufixo(codigo);
    if (natureza === 'nao_receita') {
      return Object.freeze({
        natureza: 'entrada_neutra', efeitoReceita: 'nao_aplicavel', efeitoCredito: 'inelegivel',
        cfop: codigo, regra: cfopTabela.rotuloCfop(codigo), confianca: 'alta',
      });
    }
    return Object.freeze({
      natureza: natureza === 'servico' ? 'servico_tomado' : 'compra',
      efeitoReceita: 'nao_aplicavel', efeitoCredito: 'condicionado', cfop: codigo,
      familiaCfop: natureza === 'I' || natureza === 'II' ? natureza : null,
      regra: natureza ? 'tabela_cfop_canonica' : 'cfop_entrada_nao_mapeado',
      confianca: natureza ? 'media' : 'baixa', pendente: !natureza,
    });
  }

  return Object.freeze({
    natureza: 'indeterminada', efeitoReceita: 'pendente', efeitoCredito: 'condicionado',
    cfop: codigo, regra: 'sentido_indeterminado', confianca: 'baixa', pendente: true,
  });
}

module.exports = { classificarNaturezaOperacao, naturezaSufixo };
