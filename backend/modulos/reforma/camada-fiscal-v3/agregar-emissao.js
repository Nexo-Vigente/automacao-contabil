'use strict';

const { ratearCentavos } = require('./financeiro/ratear-centavos');
const { textoPublicoCondicao } = require('./texto-publico-condicao');
const ncmOficial = require('../motor-v3/fatos/ncm-oficial');

function chaveEvidencia(doc, item) {
  if (item?.ncm) return {
    chave: `ncm:${item.ncm}`,
    tipo: 'mercadoria',
    codigo: item.ncm,
    fonte: 'NCM',
    descricaoCodigoOficial: ncmOficial.descricao(item.ncm),
  };
  if (item?.codigoServico) return { chave: `servico:${item.codigoServico}`, tipo: 'servico', codigo: item.codigoServico, fonte: 'Código de serviço' };
  if (item?.nbs) return { chave: `nbs:${item.nbs}`, tipo: 'servico', codigo: item.nbs, fonte: 'NBS' };
  if (item?.itemLc116) return { chave: `lc116:${item.itemLc116}`, tipo: 'servico', codigo: item.itemLc116, fonte: 'Item LC 116' };
  const tipo = doc?.familia === 'servico' ? 'servico'
    : doc?.familia === 'mercadoria' ? 'mercadoria' : 'indeterminado';
  return { chave: `${tipo}:sem-codigo`, tipo, codigo: null, fonte: 'Sem código fiscal' };
}

/** Rateio por maior resto: distribui todos os centavos e não cria diferença. */
function ratear(totalCentavos, itens) {
  return ratearCentavos(totalCentavos, itens.map((item) => Math.abs(Number(item?.valorCentavos) || 0)));
}

function valoresFiscaisDoDocumento(totalCentavos, itens) {
  const existentes = itens.map((item) => Number.isInteger(item?.valorCentavos) ? item.valorCentavos : 0);
  if (existentes.reduce((soma, valor) => soma + valor, 0) === totalCentavos) return existentes;
  return ratear(totalCentavos, itens);
}

function parcelaPorItem(parcelas) {
  const mapa = new Map();
  for (const parcela of parcelas || []) {
    const itemId = parcela?.unidade?.itemId;
    if (itemId) mapa.set(String(itemId), parcela);
  }
  return mapa;
}

function condicoesJuridicasDaParcela(parcela) {
  return (parcela?.justificativa?.exigencias || [])
    .filter((exigencia) => {
      const id = String(exigencia?.id || '').toLowerCase();
      const categoria = String(exigencia?.proposicao?.categoria || '').toLowerCase();
      const rotulo = String(exigencia?.rotulo || '').trim();
      if (!rotulo) return false;
      if (categoria === 'vigencia' || id.endsWith('.vigencia')) return false;
      if (/^compet[eê]ncia entre\b/i.test(rotulo)) return false;
      return ['condicao', 'gate', 'exclusao'].includes(String(exigencia?.natureza || ''));
    })
    .map((exigencia) => Object.freeze({
      id: exigencia.id || null,
      natureza: exigencia.natureza || 'condicao',
      texto: textoPublicoCondicao(exigencia),
      artigo: exigencia?.fonte?.artigo != null ? String(exigencia.fonte.artigo) : null,
      dispositivo: exigencia?.fonte?.dispositivo || null,
      anexo: exigencia?.fonte?.anexo || null,
      item: exigencia?.fonte?.item ?? null,
      documento: exigencia?.prova_que_resolve?.documento || null,
      veredicto: exigencia?.veredicto || null,
    }))
    .filter((condicao, indice, lista) => lista.findIndex((item) => item.texto === condicao.texto) === indice);
}

function novoGrupo(evidencia) {
  return {
    ...evidencia,
    cnae: null,
    cnaeStatus: 'nao_comprovado',
    valorCentavos: 0,
    notas: new Set(),
    descricoes: new Map(),
    estados: new Set(),
    fatores: new Set(),
    cravados: true,
    segmentosMotor: new Map(),
    cenariosMotor: new Map(),
    cnaesOperacionais: new Set(),
  };
}

function novoResumoTipo(tipo) {
  return {
    tipo,
    valorCentavos: 0,
    notas: new Set(),
    codigos: new Map(),
    estados: new Set(),
    fatores: new Set(),
    cravados: true,
  };
}

/**
 * Consolida saídas pela evidência que existe no documento. CNAE nunca é inferido:
 * esta camada não possui um vínculo legal auditado código fiscal → atividade do CNPJ.
 */
function agregarEmissao({ documentos = [], parcelas = [] } = {}) {
  const grupos = new Map();
  const tipos = new Map();
  const motor = parcelaPorItem(parcelas);
  let totalDocumentalCentavos = 0;
  let documentosComValor = 0;
  let documentosSemValor = 0;

  for (const doc of documentos.filter((item) => item.sentido === 'saida')) {
    if (!Number.isInteger(doc.valorTotalCentavos)) {
      documentosSemValor += 1;
      continue;
    }
    documentosComValor += 1;
    totalDocumentalCentavos += doc.valorTotalCentavos;
    const itens = doc.itens?.length ? doc.itens : [null];
    const valores = valoresFiscaisDoDocumento(doc.valorTotalCentavos, itens);
    itens.forEach((item, indice) => {
      const evidencia = chaveEvidencia(doc, item);
      const grupo = grupos.get(evidencia.chave) || novoGrupo(evidencia);
      const resumoTipo = tipos.get(evidencia.tipo) || novoResumoTipo(evidencia.tipo);
      grupo.valorCentavos += valores[indice];
      resumoTipo.valorCentavos += valores[indice];
      grupo.notas.add(String(doc.id));
      resumoTipo.notas.add(String(doc.id));
      if (evidencia.codigo) resumoTipo.codigos.set(evidencia.codigo, evidencia.fonte);
      if (item?.descricao) {
        const descricao = String(item.descricao).replace(/\s+/g, ' ').trim();
        if (descricao) grupo.descricoes.set(descricao,
          (grupo.descricoes.get(descricao) || 0) + Math.abs(valores[indice]));
      }
      const resolvida = item?.id ? motor.get(String(item.id)) : null;
      if (resolvida) {
        for (const cnae of resolvida.identificacaoOperacional?.cnaesIdentificados || []) {
          grupo.cnaesOperacionais.add(String(cnae));
        }
        grupo.estados.add(resolvida.estado || 'desconhecido');
        resumoTipo.estados.add(resolvida.estado || 'desconhecido');
        const fator = resolvida.tratamento?.fator;
        grupo.fatores.add(fator == null ? 'sem_fator' : String(Number(fator)));
        resumoTipo.fatores.add(fator == null ? 'sem_fator' : String(Number(fator)));
        if (!resolvida.tratamento?.cravado) {
          grupo.cravados = false;
          resumoTipo.cravados = false;
        }
        const condicoesJuridicas = condicoesJuridicasDaParcela(resolvida);
        const fatorNorma = resolvida.tratamento?.fatorNorma == null
          ? null : Number(resolvida.tratamento.fatorNorma);
        const fatorSemCondicao = resolvida.cenarios?.conservador == null
          ? 1 : Number(resolvida.cenarios.conservador);
        const fatorComCondicao = resolvida.cenarios?.comProva == null
          ? fatorNorma : Number(resolvida.cenarios.comProva);
        const cenarioCondicional = condicoesJuridicas.length > 0
          && fatorComCondicao != null && fatorSemCondicao != null
          && fatorComCondicao !== fatorSemCondicao;
        const chaveCondicoes = condicoesJuridicas.map((condicao) => condicao.id || condicao.texto).join(',');
        const chaveSegmento = [resolvida.estado || 'desconhecido', fator == null ? 'sem_fator' : fator,
          resolvida.norma?.artigo || 'sem_artigo', resolvida.norma?.camada || 'sem_camada',
          resolvida.tratamento?.efeito?.tipo || 'sem_efeito',
          chaveCondicoes || 'sem_condicao'].join('|');
        const segmento = grupo.segmentosMotor.get(chaveSegmento) || {
          estado: resolvida.estado || 'desconhecido', fator: fator == null ? null : Number(fator),
          fatorNorma,
          cravado: Boolean(resolvida.tratamento?.cravado), artigo: resolvida.norma?.artigo || null,
          artigoEnquadramento: resolvida.norma?.artigoEnquadramento || null,
          artigoEfeito: resolvida.norma?.artigoEfeito || null,
          efeito: resolvida.tratamento?.efeito || null,
          camada: resolvida.norma?.camada || null,
          rotulo: resolvida.tratamento?.rotulo || null, valorCentavos: 0, competencias: new Set(),
          origens: new Set(), descricoes: new Map(), condicoesJuridicas,
          cenarioCondicional, fatorComCondicao, fatorSemCondicao,
        };
        segmento.valorCentavos += valores[indice];
        if (item?.descricao) {
          const descricao = String(item.descricao).replace(/\s+/g, ' ').trim();
          if (descricao) segmento.descricoes.set(descricao,
            (segmento.descricoes.get(descricao) || 0) + Math.abs(valores[indice]));
        }
        if (doc?.competencia) segmento.competencias.add(String(doc.competencia));
        for (const ancora of resolvida.justificativa?.ancoras || []) {
          if (ancora?.tipo) segmento.origens.add(String(ancora.tipo));
        }
        grupo.segmentosMotor.set(chaveSegmento, segmento);
        for (const alternativa of resolvida.cenarios?.alternativas || []) {
          if (alternativa.fator == null) continue;
          const chaveAlternativa = [alternativa.fator, alternativa.artigo || 'sem_artigo',
            alternativa.camada || 'sem_camada'].join('|');
          const cenario = grupo.cenariosMotor.get(chaveAlternativa) || {
            fator: Number(alternativa.fator), artigo: alternativa.artigo || null,
            camada: alternativa.camada || null,
            rotulo: alternativa.rotulo || null, estado: alternativa.estado || 'duvida',
            valorCentavos: 0, competencias: new Set(), descricoes: new Map(),
          };
          cenario.valorCentavos += valores[indice];
          if (item?.descricao) {
            const descricao = String(item.descricao).replace(/\s+/g, ' ').trim();
            if (descricao) cenario.descricoes.set(descricao,
              (cenario.descricoes.get(descricao) || 0) + Math.abs(valores[indice]));
          }
          if (doc?.competencia) cenario.competencias.add(String(doc.competencia));
          grupo.cenariosMotor.set(chaveAlternativa, cenario);
        }
      }
      grupos.set(evidencia.chave, grupo);
      tipos.set(evidencia.tipo, resumoTipo);
    });
  }

  const ordenados = [...grupos.values()].sort((a, b) =>
    b.valorCentavos - a.valorCentavos || a.chave.localeCompare(b.chave));
  const percentuais = totalDocumentalCentavos > 0
    ? ratear(10000, ordenados.map((grupo) => ({ valorCentavos: grupo.valorCentavos })))
    : ordenados.map(() => null);
  const linhas = ordenados.map((grupo, indice) => Object.freeze({
    chave: grupo.chave,
    tipo: grupo.tipo,
    codigo: grupo.codigo,
    fonte: grupo.fonte,
    descricaoCodigoOficial: grupo.descricaoCodigoOficial || null,
    cnae: grupo.cnae,
    cnaeStatus: grupo.cnaeStatus,
    cnaesOperacionais: Object.freeze([...grupo.cnaesOperacionais].sort()),
    valorCentavos: grupo.valorCentavos,
    /** Pontos percentuais com dois decimais; a soma das linhas fecha em 100,00%. */
    percentual: percentuais[indice] == null ? null : percentuais[indice] / 100,
    notas: grupo.notas.size,
    descricoes: Object.freeze([...grupo.descricoes.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5).map(([descricao]) => descricao)),
    estadosMotor: Object.freeze([...grupo.estados]),
    fatoresMotor: Object.freeze([...grupo.fatores]),
    fatorCravado: grupo.fatores.size === 1 && !grupo.fatores.has('sem_fator') && grupo.cravados,
    segmentosMotor: Object.freeze([...grupo.segmentosMotor.values()].map((segmento) => Object.freeze({
      ...segmento,
      competencias: Object.freeze([...segmento.competencias].sort()),
      origens: Object.freeze([...segmento.origens].sort()),
      descricoes: Object.freeze([...segmento.descricoes.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5).map(([descricao]) => descricao)),
    }))),
    cenariosMotor: Object.freeze([...grupo.cenariosMotor.values()].map((cenario) => Object.freeze({
      ...cenario, competencias: Object.freeze([...cenario.competencias].sort()),
      descricoes: Object.freeze([...cenario.descricoes.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5).map(([descricao]) => descricao)),
    }))),
  }));

  const totalLinhas = linhas.reduce((soma, linha) => soma + linha.valorCentavos, 0);
  if (totalLinhas !== totalDocumentalCentavos) {
    throw new Error(`CAMADA_FISCAL_V3_EMISSAO_CONSERVACAO: ${totalLinhas} != ${totalDocumentalCentavos}`);
  }
  const ordemTipos = { mercadoria: 0, servico: 1, indeterminado: 2 };
  const tiposOrdenados = [...tipos.values()].sort((a, b) =>
    (ordemTipos[a.tipo] ?? 9) - (ordemTipos[b.tipo] ?? 9));
  const percentuaisTipo = totalDocumentalCentavos > 0
    ? ratear(10000, tiposOrdenados.map((item) => ({ valorCentavos: item.valorCentavos })))
    : tiposOrdenados.map(() => null);
  const porTipo = tiposOrdenados.map((item, indice) => Object.freeze({
    tipo: item.tipo,
    valorCentavos: item.valorCentavos,
    percentual: percentuaisTipo[indice] == null ? null : percentuaisTipo[indice] / 100,
    notas: item.notas.size,
    codigos: Object.freeze([...item.codigos].map(([codigo, fonte]) => Object.freeze({ codigo, fonte }))),
    estadosMotor: Object.freeze([...item.estados]),
    fatoresMotor: Object.freeze([...item.fatores]),
    fatorCravado: item.fatores.size === 1 && !item.fatores.has('sem_fator') && item.cravados,
  }));
  const totalTipos = porTipo.reduce((soma, item) => soma + item.valorCentavos, 0);
  if (totalTipos !== totalDocumentalCentavos) {
    throw new Error(`CAMADA_FISCAL_V3_EMISSAO_TIPOS_CONSERVACAO: ${totalTipos} != ${totalDocumentalCentavos}`);
  }
  return Object.freeze({
    linhas: Object.freeze(linhas),
    porTipo: Object.freeze(porTipo),
    totalDocumentalCentavos,
    totalLinhasCentavos: totalLinhas,
    documentosComValor,
    documentosSemValor,
    vinculoCnae: 'somente_com_prova',
  });
}

module.exports = { agregarEmissao, ratear, chaveEvidencia };
