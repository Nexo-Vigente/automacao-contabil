'use strict';

function somarConhecidos(documentos, seletor) {
  let total = 0;
  let conhecidos = 0;
  for (const doc of documentos) {
    const valor = seletor(doc);
    if (Number.isInteger(valor)) { total += valor; conhecidos += 1; }
  }
  return { total, conhecidos };
}

function criarPeriodoFiscal({ empresaId, competencias, documentos } = {}) {
  const docs = Object.freeze([...(documentos || [])]);
  const comps = Object.freeze([...new Set(competencias || docs.map((d) => d.competencia))].sort());
  const porSentido = { entrada: 0, saida: 0, indeterminado: 0 };
  const porFamilia = { mercadoria: 0, servico: 0, misto: 0, indeterminado: 0 };
  const porCompetencia = Object.create(null);
  for (const doc of docs) {
    porSentido[doc.sentido] += 1;
    porFamilia[doc.familia] += 1;
    porCompetencia[doc.competencia] = (porCompetencia[doc.competencia] || 0) + 1;
  }
  const valores = somarConhecidos(docs, (d) => d.valorTotalCentavos);

  return Object.freeze({
    empresaId: Number(empresaId),
    competencias: comps,
    documentos: docs,
    quantidade: docs.length,
    porSentido: Object.freeze(porSentido),
    porFamilia: Object.freeze(porFamilia),
    porCompetencia: Object.freeze(porCompetencia),
    valorConhecidoCentavos: valores.total,
    documentosComValor: valores.conhecidos,
    documentosSemValor: docs.length - valores.conhecidos,
  });
}

module.exports = { criarPeriodoFiscal };
