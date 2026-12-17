'use strict';

const { criarItemFiscal } = require('../contratos/item-fiscal');

function primeiro(...valores) {
  return valores.find((v) => v != null && v !== '') ?? null;
}

function itensBrutos(row = {}) {
  const dados = row.dados_parseados || {};
  return Array.isArray(dados.itens) ? dados.itens : [];
}

function adaptarItem(row, bruto, indice) {
  return criarItemFiscal({
    id: `${row.id}:${primeiro(bruto.id, bruto.nItem, indice)}`,
    numero: primeiro(bruto.nItem, bruto.numero),
    descricao: primeiro(bruto.descricao, bruto.xProd, bruto.nome),
    valor: primeiro(bruto.valor, bruto.valor_total, bruto.vProd),
    ncm: bruto.ncm,
    nbs: bruto.nbs,
    cfop: bruto.cfop,
    csosn: bruto.csosn,
    cstIcms: primeiro(bruto.cstIcms, bruto.cst_icms),
    cstIpi: primeiro(bruto.cstIpi, bruto.cst_ipi),
    codigoServico: primeiro(bruto.codigo_servico, bruto.codigoServico),
    itemLc116: primeiro(bruto.item_lc116, bruto.itemLc116),
    cClassTrib: primeiro(bruto.cClassTrib, bruto.c_class_trib),
    codigoProduto: primeiro(bruto.cProd, bruto.codigo_produto),
    componentesFinanceiros: {
      desconto: primeiro(bruto.vDesc, bruto.desconto),
      frete: primeiro(bruto.vFrete, bruto.frete),
      seguro: primeiro(bruto.vSeg, bruto.seguro),
      outrasDespesas: primeiro(bruto.vOutro, bruto.outras_despesas),
      ipi: primeiro(bruto.vIPI, bruto.ipi),
      icmsSt: primeiro(bruto.vICMSST, bruto.icms_st),
    },
    tributos: {
      icms: {
        baseCalculo: primeiro(bruto.vBCIcms, bruto.vBCICMS, bruto.base_icms),
        aliquota: primeiro(bruto.pICMS, bruto.aliquota_icms),
        valor: primeiro(bruto.vICMS, bruto.valor_icms),
        valorSt: primeiro(bruto.vICMSST, bruto.icms_st),
      },
      ipi: {
        baseCalculo: primeiro(bruto.vBCIpi, bruto.vBCIPI, bruto.base_ipi),
        aliquota: primeiro(bruto.pIPI, bruto.aliquota_ipi),
        valor: primeiro(bruto.vIPI, bruto.valor_ipi),
      },
    },
    evidencia: { origem: 'dados_parseados.itens', indice },
  });
}

function itemSinteticoServico(row) {
  const valor = primeiro(row._valorFiscal, row.valor_servico, row.valor_receita);
  if (!row.codigo_servico && !row.descricao_servico && valor == null) return [];
  return [criarItemFiscal({
    id: `${row.id}:nota`,
    descricao: row.descricao_servico,
    valor,
    codigoServico: row.codigo_servico,
    itemLc116: primeiro(row.dados_parseados?.itemLc116, row.dados_parseados?.item_lc116),
    nbs: row.dados_parseados?.nbs,
    evidencia: { origem: 'cabecalho_nota' },
  })];
}

module.exports = { primeiro, itensBrutos, adaptarItem, itemSinteticoServico };
