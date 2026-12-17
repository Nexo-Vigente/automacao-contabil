'use strict';

const GRUPOS = Object.freeze({
  cbs: Object.freeze(['pis', 'cofins']),
  ibs: Object.freeze(['icms', 'iss']),
  permanece: Object.freeze(['irpj', 'csll', 'cpp', 'ipi']),
});

function centavos(valor, campo) {
  const numero = Number(valor ?? 0);
  if (!Number.isSafeInteger(numero)) {
    throw new Error(`DOCUMENTO_V3_C1_CENTAVOS_INVALIDOS: ${campo}`);
  }
  return numero;
}

function somar(valores, chaves) {
  return chaves.reduce((total, chave) => total + centavos(valores?.[chave], chave), 0);
}

/**
 * O C1 é uma ilustração única, como na 2.001. Ele não escolhe regra nem recalcula DAS:
 * traduz somente a primeira guia que o B2 já fechou em centavos.
 */
function montarTransicao(composicaoDas) {
  const guias = Array.isArray(composicaoDas?.guias) ? composicaoDas.guias : [];
  if (!composicaoDas?.calculavel || !guias.length) {
    return Object.freeze({ calculavel: false,
      motivo: composicaoDas?.motivo || 'Composição do DAS indisponível' });
  }

  const guia = guias[0];
  const cbsCentavos = somar(guia.valores, GRUPOS.cbs);
  const ibsCentavos = somar(guia.valores, GRUPOS.ibs);
  const permaneceCentavos = somar(guia.valores, GRUPOS.permanece);
  const totalCentavos = cbsCentavos + ibsCentavos + permaneceCentavos;
  const dasCentavos = centavos(guia.dasCentavos, 'dasCentavos');
  if (totalCentavos !== dasCentavos) {
    throw new Error(`DOCUMENTO_V3_C1_NAO_CONSERVA: ${totalCentavos} != ${dasCentavos}`);
  }

  return Object.freeze({
    calculavel: true,
    competencia: composicaoDas.competencia || null,
    anexosLabel: guia.anexosLabel || null,
    receitaCentavos: centavos(guia.receitaCentavos, 'receitaCentavos'),
    cbsCentavos,
    ibsCentavos,
    permaneceCentavos,
    totalCentavos,
    temIpi: centavos(guia.valores?.ipi, 'ipi') > 0,
    cenario: guias.length > 1 || !!composicaoDas.multiCenario,
    precisao: composicaoDas.precisao || null,
  });
}

module.exports = { montarTransicao, somar, centavos, GRUPOS };
