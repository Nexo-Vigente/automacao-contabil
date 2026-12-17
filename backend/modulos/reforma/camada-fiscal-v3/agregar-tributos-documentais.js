'use strict';

function novoTributo(unidade) {
  return {
    unidade,
    valorCentavos: 0,
    baseCalculoCentavos: 0,
    registrosElegiveis: 0,
    registrosComValor: 0,
    registrosComBase: 0,
    registrosComAliquota: 0,
    retidos: 0,
    aliquotas: new Map(),
    csts: new Map(),
    csosn: new Map(),
  };
}

function novoGrupo() {
  return {
    documentos: 0,
    receitaDocumentalCentavos: 0,
    iss: novoTributo('documento'),
    icms: novoTributo('item'),
    ipi: novoTributo('item'),
  };
}

function assinado(valor, referencia) {
  if (!Number.isSafeInteger(valor)) return null;
  return referencia < 0 ? -Math.abs(valor) : Math.abs(valor);
}

function contar(mapa, chave) {
  if (chave == null || chave === '') return;
  const texto = String(chave);
  mapa.set(texto, (mapa.get(texto) || 0) + 1);
}

function somarRegistro(destino, tributo, referenciaCentavos, codigos = {}) {
  destino.registrosElegiveis += 1;
  const valor = assinado(tributo?.valorCentavos, referenciaCentavos);
  const base = assinado(tributo?.baseCalculoCentavos, referenciaCentavos);
  if (valor != null) {
    destino.valorCentavos += valor;
    destino.registrosComValor += 1;
  }
  if (base != null) {
    destino.baseCalculoCentavos += base;
    destino.registrosComBase += 1;
  }
  if (Number.isSafeInteger(tributo?.aliquotaBp)) {
    destino.registrosComAliquota += 1;
    const atual = destino.aliquotas.get(tributo.aliquotaBp) || {
      aliquotaBp: tributo.aliquotaBp, registros: 0, baseCalculoCentavos: 0,
      valorCentavos: 0,
    };
    atual.registros += 1;
    if (base != null) atual.baseCalculoCentavos += base;
    if (valor != null) atual.valorCentavos += valor;
    destino.aliquotas.set(tributo.aliquotaBp, atual);
  }
  if (tributo?.retido === true) destino.retidos += 1;
  contar(destino.csts, codigos.cst);
  contar(destino.csosn, codigos.csosn);
}

function fecharTributo(tributo) {
  return Object.freeze({
    unidade: tributo.unidade,
    valorCentavos: tributo.valorCentavos,
    baseCalculoCentavos: tributo.baseCalculoCentavos,
    registrosElegiveis: tributo.registrosElegiveis,
    registrosComValor: tributo.registrosComValor,
    registrosSemValor: tributo.registrosElegiveis - tributo.registrosComValor,
    registrosComBase: tributo.registrosComBase,
    registrosComAliquota: tributo.registrosComAliquota,
    retidos: tributo.retidos,
    aliquotas: Object.freeze([...tributo.aliquotas.values()]
      .sort((a, b) => a.aliquotaBp - b.aliquotaBp).map(Object.freeze)),
    csts: Object.freeze(Object.fromEntries([...tributo.csts.entries()].sort())),
    csosn: Object.freeze(Object.fromEntries([...tributo.csosn.entries()].sort())),
  });
}

function fecharGrupo(grupo) {
  return Object.freeze({
    documentos: grupo.documentos,
    receitaDocumentalCentavos: grupo.receitaDocumentalCentavos,
    iss: fecharTributo(grupo.iss),
    icms: fecharTributo(grupo.icms),
    ipi: fecharTributo(grupo.ipi),
  });
}

/**
 * Consolida somente evidência tributária presente nos documentos normalizados.
 * Não cria alíquota, não interpreta benefício e não calcula imposto ausente.
 */
function agregarTributosDocumentais({ documentos = [] } = {}) {
  const porSentido = {
    entrada: novoGrupo(),
    saida: novoGrupo(),
    indeterminado: novoGrupo(),
  };
  const porCompetencia = new Map();

  for (const documento of documentos || []) {
    const sentido = porSentido[documento?.sentido] ? documento.sentido : 'indeterminado';
    const competencia = String(documento?.competencia || 'sem_competencia');
    const grupos = [porSentido[sentido]];
    if (!porCompetencia.has(competencia)) porCompetencia.set(competencia, novoGrupo());
    grupos.push(porCompetencia.get(competencia));

    for (const grupo of grupos) {
      grupo.documentos += 1;
      if (Number.isSafeInteger(documento?.valorTotalCentavos)) {
        grupo.receitaDocumentalCentavos += documento.valorTotalCentavos;
      }
      if (documento?.familia === 'servico') {
        somarRegistro(grupo.iss, documento.tributos?.iss,
          documento.valorTotalCentavos || 0);
      }
      if (documento?.familia === 'mercadoria') {
        for (const item of documento.itens || []) {
          const referencia = Number.isSafeInteger(item?.valorCentavos) ? item.valorCentavos : 0;
          somarRegistro(grupo.icms, item.tributos?.icms, referencia, {
            cst: item.cstIcms, csosn: item.csosn,
          });
          somarRegistro(grupo.ipi, item.tributos?.ipi, referencia, { cst: item.cstIpi });
        }
      }
    }
  }

  return Object.freeze({
    schema: 'tributos_documentais_v1',
    politica: 'somente_dado_documental_sem_inferencia',
    porSentido: Object.freeze(Object.fromEntries(
      Object.entries(porSentido).map(([sentido, grupo]) => [sentido, fecharGrupo(grupo)])
    )),
    porCompetencia: Object.freeze(Object.fromEntries(
      [...porCompetencia.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([competencia, grupo]) => [competencia, fecharGrupo(grupo)])
    )),
  });
}

module.exports = { agregarTributosDocumentais };
