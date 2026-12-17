'use strict';

function texto(valor) {
  const s = String(valor == null ? '' : valor).trim();
  return s || null;
}

function digitos(valor) {
  const s = String(valor == null ? '' : valor).replace(/\D/g, '');
  return s || null;
}

function centavosOuNull(valor) {
  if (valor == null || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function pontosBaseOuNull(valorPercentual) {
  if (valorPercentual == null || valorPercentual === '') return null;
  const numero = Number(valorPercentual);
  if (!Number.isFinite(numero) || numero < 0 || numero > 100) return null;
  return Math.round(numero * 100);
}

function tributoItem(dados = {}, codigo = {}) {
  const baseCalculoCentavos = dados.baseCalculoCentavos == null
    ? centavosOuNull(dados.baseCalculo) : Number(dados.baseCalculoCentavos);
  const aliquotaBp = dados.aliquotaBp == null
    ? pontosBaseOuNull(dados.aliquota) : Number(dados.aliquotaBp);
  const valorCentavos = dados.valorCentavos == null
    ? centavosOuNull(dados.valor) : Number(dados.valorCentavos);
  for (const valor of [baseCalculoCentavos, aliquotaBp, valorCentavos]) {
    if (valor != null && (!Number.isSafeInteger(valor) || valor < 0)) {
      throw new Error('CAMADA_FISCAL_V3_TRIBUTO_ITEM_INVALIDO');
    }
  }
  return Object.freeze({
    baseCalculoCentavos,
    aliquotaBp,
    valorCentavos,
    ...codigo,
  });
}

function criarItemFiscal(dados = {}) {
  const valorCentavos = dados.valorCentavos == null
    ? centavosOuNull(dados.valor)
    : Number(dados.valorCentavos);
  /* Devolucoes preservam sinal negativo. O contrato fiscal nao pode apagar o
     estorno antes de ele chegar ao RBT12 e ao Motor V3. */
  if (valorCentavos != null && !Number.isInteger(valorCentavos)) {
    throw new Error('CAMADA_FISCAL_V3_ITEM_VALOR_INVALIDO');
  }
  const componentesEntrada = dados.componentesFinanceiros || {};
  const componente = (nome, nomeCentavos) => componentesEntrada[nomeCentavos] != null
    ? Number(componentesEntrada[nomeCentavos])
    : (centavosOuNull(componentesEntrada[nome]) || 0);
  const componentesFinanceiros = Object.freeze({
    descontoCentavos: componente('desconto', 'descontoCentavos'),
    freteCentavos: componente('frete', 'freteCentavos'),
    seguroCentavos: componente('seguro', 'seguroCentavos'),
    outrasDespesasCentavos: componente('outrasDespesas', 'outrasDespesasCentavos'),
    ipiCentavos: componente('ipi', 'ipiCentavos'),
    icmsStCentavos: componente('icmsSt', 'icmsStCentavos'),
  });
  const valorDocumentalCalculadoCentavos = valorCentavos == null ? null
    : valorCentavos
      - componentesFinanceiros.descontoCentavos
      + componentesFinanceiros.freteCentavos
      + componentesFinanceiros.seguroCentavos
      + componentesFinanceiros.outrasDespesasCentavos
      + componentesFinanceiros.ipiCentavos
      + componentesFinanceiros.icmsStCentavos;

  return Object.freeze({
    id: texto(dados.id),
    numero: texto(dados.numero),
    descricao: texto(dados.descricao),
    valorCentavos,
    ncm: digitos(dados.ncm),
    nbs: digitos(dados.nbs),
    cfop: digitos(dados.cfop),
    csosn: digitos(dados.csosn),
    cstIcms: digitos(dados.cstIcms),
    cstIpi: digitos(dados.cstIpi),
    codigoServico: texto(dados.codigoServico),
    itemLc116: texto(dados.itemLc116),
    cClassTrib: texto(dados.cClassTrib),
    codigoProduto: texto(dados.codigoProduto),
    componentesFinanceiros,
    tributos: Object.freeze({
      icms: tributoItem(dados.tributos?.icms, {
        cst: digitos(dados.cstIcms),
        csosn: digitos(dados.csosn),
        valorStCentavos: dados.tributos?.icms?.valorStCentavos == null
          ? centavosOuNull(dados.tributos?.icms?.valorSt)
          : Number(dados.tributos.icms.valorStCentavos),
      }),
      ipi: tributoItem(dados.tributos?.ipi, {
        cst: digitos(dados.cstIpi),
      }),
    }),
    valorDocumentalCalculadoCentavos: dados.valorDocumentalCalculadoCentavos == null
      ? valorDocumentalCalculadoCentavos : Number(dados.valorDocumentalCalculadoCentavos),
    valorOriginalCentavos: dados.valorOriginalCentavos == null
      ? null : Number(dados.valorOriginalCentavos),
    ajusteDocumentoCentavos: dados.ajusteDocumentoCentavos == null
      ? null : Number(dados.ajusteDocumentoCentavos),
    naturezaOperacao: dados.naturezaOperacao
      ? Object.freeze({ ...dados.naturezaOperacao }) : null,
    evidencia: Object.freeze({ ...(dados.evidencia || {}) }),
  });
}

module.exports = {
  criarItemFiscal, centavosOuNull, pontosBaseOuNull, tributoItem, digitos, texto,
};
