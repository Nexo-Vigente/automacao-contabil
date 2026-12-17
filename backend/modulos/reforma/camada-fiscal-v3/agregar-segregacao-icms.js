'use strict';

function codigo(valor) {
  const digitos = String(valor == null ? '' : valor).replace(/\D/g, '');
  return digitos ? String(Number(digitos)) : null;
}

function classificacaoIcms(item = {}) {
  const csosn = codigo(item.csosn);
  const cstIcms = codigo(item.cstIcms);
  if (csosn === '500' || cstIcms === '60') return 'com_st';
  if (csosn || cstIcms) return 'sem_st_identificada';
  return 'sem_identificacao';
}

/**
 * Segrega a receita comercial do mês exclusivamente pelos códigos declarados
 * no item fiscal. CFOP, NCM, descrição e valor de ICMS-ST são evidências, mas
 * não promovem receita a ST sem CSOSN 500 ou CST 60.
 *
 * Qualquer item sem código e qualquer residual documental permanecem na base
 * normal. Assim, falta de XML nunca cria uma exclusão de ICMS por inferência.
 */
function agregarSegregacaoIcms({ documentos = [] } = {}) {
  let comStCentavos = 0;
  let semStIdentificadaCentavos = 0;
  let semIdentificacaoCentavos = 0;
  let documentosComercio = 0;
  let itensComSt = 0;
  let itensSemStIdentificada = 0;
  let itensSemIdentificacao = 0;
  let documentosComSegregacaoManual = 0;

  for (const documento of documentos || []) {
    if (documento?.sentido !== 'saida' || documento?.familia !== 'mercadoria') continue;
    documentosComercio += 1;
    if (documento.segregacaoIcmsManual) {
      comStCentavos += documento.segregacaoIcmsManual.comStCentavos;
      semStIdentificadaCentavos += documento.segregacaoIcmsManual.normalCentavos;
      documentosComSegregacaoManual += 1;
      continue;
    }
    let totalItensCentavos = 0;
    for (const item of documento.itens || []) {
      const valorCentavos = Number.isSafeInteger(item?.valorCentavos) ? item.valorCentavos : 0;
      totalItensCentavos += valorCentavos;
      const classe = classificacaoIcms(item);
      if (classe === 'com_st') {
        comStCentavos += valorCentavos;
        itensComSt += 1;
      } else if (classe === 'sem_st_identificada') {
        semStIdentificadaCentavos += valorCentavos;
        itensSemStIdentificada += 1;
      } else {
        semIdentificacaoCentavos += valorCentavos;
        itensSemIdentificacao += 1;
      }
    }
    const totalDocumentoCentavos = Number.isSafeInteger(documento.valorTotalCentavos)
      ? documento.valorTotalCentavos : totalItensCentavos;
    const residualCentavos = totalDocumentoCentavos - totalItensCentavos;
    if (residualCentavos !== 0) semIdentificacaoCentavos += residualCentavos;
  }

  const normalCentavos = semStIdentificadaCentavos + semIdentificacaoCentavos;
  const totalComercioCentavos = comStCentavos + normalCentavos;
  return Object.freeze({
    criterio: documentosComSegregacaoManual
      ? 'xml_csosn_500_ou_cst_60_e_ajuste_manual_confirmado'
      : 'xml_csosn_500_ou_cst_60',
    comStCentavos,
    semStIdentificadaCentavos,
    semIdentificacaoCentavos,
    normalCentavos,
    totalComercioCentavos,
    documentosComercio,
    itensComSt,
    itensSemStIdentificada,
    itensSemIdentificacao,
    documentosComSegregacaoManual,
  });
}

module.exports = { agregarSegregacaoIcms, classificacaoIcms };
