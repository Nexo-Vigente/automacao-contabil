'use strict';

const { criarPeriodoFiscal } = require('./contratos/periodo-fiscal');

function agregarPeriodo({ empresaId, competencias, documentos } = {}) {
  return criarPeriodoFiscal({ empresaId, competencias, documentos });
}

/**
 * Recorta um período já carregado sem consultar o banco novamente.
 *
 * O recorte é explícito: quem chama informa as competências. Isso impede que
 * RBT12 (contexto anual) e mês de referência (simulação) virem um agregado
 * ambíguo ou dependam de filtro escondido dentro do motor.
 */
function recortarPeriodo(periodo, competencias = []) {
  if (!periodo || !Array.isArray(periodo.documentos)) {
    throw new Error('CAMADA_FISCAL_V3_PERIODO_INVALIDO');
  }
  const comps = [...new Set((competencias || []).map(String).filter(Boolean))].sort();
  if (!comps.length) throw new Error('CAMADA_FISCAL_V3_RECORTE_SEM_COMPETENCIA');
  const permitidas = new Set(comps);
  return criarPeriodoFiscal({
    empresaId: periodo.empresaId,
    competencias: comps,
    documentos: periodo.documentos.filter((doc) => permitidas.has(String(doc.competencia))),
  });
}

module.exports = { agregarPeriodo, recortarPeriodo };
