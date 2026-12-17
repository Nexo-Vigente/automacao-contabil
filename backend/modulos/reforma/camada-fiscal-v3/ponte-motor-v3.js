'use strict';

function paraMotorV3(periodo) {
  const documentos = [];
  let itensSemValor = 0;
  for (const doc of periodo?.documentos || []) {
    const itens = [];
    for (const item of doc.itens || []) {
      if (!Number.isInteger(item.valorCentavos) || item.valorCentavos === 0) {
        itensSemValor += 1;
        continue;
      }
      itens.push({
        id: item.id,
        ncm: item.ncm,
        nbs: item.nbs,
        cfop: item.cfop,
        codigoServico: item.codigoServico,
        itemLc116: item.itemLc116,
        cClassTrib: item.cClassTrib,
        naturezaOperacao: item.naturezaOperacao,
        valorOriginal: Number.isInteger(item.valorOriginalCentavos)
          ? item.valorOriginalCentavos / 100 : null,
        descricao: item.descricao,
        valor: item.valorCentavos / 100,
        sentido: doc.sentido,
      });
    }
    if (!itens.length) continue;
    documentos.push({
      documento: {
        id: doc.id,
        competencia: doc.competencia,
        tipo: doc.tipo,
        sentido: doc.sentido,
        familia: doc.familia,
        ref: `nota:${doc.id}`,
      },
      itens,
    });
  }
  return Object.freeze({ documentos: Object.freeze(documentos), itensSemValor });
}

module.exports = { paraMotorV3 };
