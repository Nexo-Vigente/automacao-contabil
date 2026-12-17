'use strict';

// PAGTOWEB: código 09 = DAS (não confundir com tipo 2 = participante CNPJ).
function dadosConsultaPagamentosDas(dataInicial, dataFinal) {
  return {
    intervaloDataArrecadacao: { dataInicial, dataFinal },
    codigoTipoDocumentoLista: [9],
    primeiroDaPagina: 0,
    tamanhoDaPagina: 100,
  };
}

// O campo dados já foi decodificado pelo cliente: a resposta oficial é um array.
// Preserva compatibilidade com envelopes antigos/fixtures.
function normalizarDocumentosPagamentos(dados) {
  if (Array.isArray(dados)) return dados;
  if (Array.isArray(dados?.documentos)) return dados.documentos;
  if (Array.isArray(dados?.listaDocumentos)) return dados.listaDocumentos;
  return [];
}

function separarValoresPagamento(doc) {
  const numero = (v) => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
  return {
    valorPrincipal: numero(doc?.valorPrincipal),
    valorMulta: numero(doc?.valorMulta),
    valorJuros: numero(doc?.valorJuros),
    valorTotal: numero(doc?.valorTotal),
  };
}

// Uma guia pode quitar várias competências. Nunca repetir seu total em cada mês.
function valoresDaCompetencia(doc, periodo) {
  const pa = (v) => String(v || '').replace(/\D/g, '').slice(0, 6);
  const partes = Array.isArray(doc.desmembramentos) ? doc.desmembramentos : [];
  if (!partes.length) {
    return doc.periodoApuracao && pa(doc.periodoApuracao) !== pa(periodo)
      ? separarValoresPagamento(null) : separarValoresPagamento(doc);
  }
  const itens = partes.filter((p) => pa(p.periodoApuracao) === pa(periodo) && pa(periodo));
  const valores = separarValoresPagamento(null);
  for (const campo of Object.keys(valores)) {
    const numeros = itens.map((p) => separarValoresPagamento(p)[campo]);
    valores[campo] = numeros.length && numeros.every((n) => n !== null)
      ? numeros.reduce((s, n) => s + Math.round(n * 100), 0) / 100 : null;
  }
  return valores;
}

function detalharPainel(painel, documentos) {
  const normalizar = (n) => String(n || '').replace(/^0+/, '');
  return { ...painel, competencias: (painel.competencias || []).map((c) => {
    const doc = documentos.find((d) => normalizar(d.numeroDocumento) && normalizar(d.numeroDocumento) === normalizar(c.numeroDas));
    const pagamento = doc ? { ...c.pagamento, ...valoresDaCompetencia(doc, c.periodoApuracao),
      dataArrecadacao: doc.dataArrecadacao ?? c.pagamento?.dataArrecadacao,
      numeroDocumento: doc.numeroDocumento } : c.pagamento;
    const corresponde = pagamento && normalizar(c.numeroDas) && normalizar(c.numeroDas) === normalizar(pagamento.numeroDocumento);
    return { ...c, pagamento, valorPrincipal: corresponde ? pagamento.valorPrincipal ?? null : null,
      valorMulta: corresponde ? pagamento.valorMulta ?? null : null,
      valorJuros: corresponde ? pagamento.valorJuros ?? null : null,
      valorTotalPago: corresponde ? pagamento.valorTotal ?? null : null,
      valorDeclarado: corresponde ? pagamento.valorPrincipal ?? null : c.pagamento ? null : c.valorDeclarado };
  }) };
}

module.exports = { dadosConsultaPagamentosDas, normalizarDocumentosPagamentos, separarValoresPagamento, detalharPainel };
