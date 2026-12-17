/**
 * O contrato de saída do motor. Congela e valida.
 *
 * Três invariantes estruturais, que existem para tornar os defeitos anteriores
 * impossíveis por construção — não evitados por disciplina:
 *
 *  1. **Não existe `fator` no topo.** Para ler o número é obrigatório entrar em
 *     `parcela.tratamento.fator`, e ali `parcela.estado` está do lado.
 *  2. **Simular ≠ cravar.** O fator do cenário pode sair em `condicionado`/`duvida` —
 *     é o que o PDF sempre mostrou, com a tese embaixo. O que exige prova é `cravado`:
 *     afirmar como fato consumado.
 *  3. **A chave de agrupamento é emitida aqui.** O consumidor não a constrói — logo
 *     não consegue agrupar só por fator, que foi o defeito de `simulacao-fatos-v2.js`.
 */
'use strict';

const estados = require('./nucleo/estado');
const { verificarProibidos } = require('./constituicao');
const metadadosPublicos = require('./metadados-publicos');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Congelamento profundo. `Object.freeze` é raso: sem isto, `parcela.tratamento.fator`
 * continuaria gravável e o invariante nº 1 seria só uma intenção.
 */
function congelar(obj) {
  if (obj === null || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const v of Object.values(obj)) congelar(v);
  return obj;
}

/**
 * Chave de agrupamento. Emitida pelo motor, sempre com o estado dentro.
 * É o que impede um consumidor a jusante de somar dúvida com confirmado.
 */
function chaveAgrupamento(parcela) {
  const f = parcela?.tratamento?.fator;
  const fator = f == null ? 'sem_fator' : String(Number(f));
  return `${parcela.estado}|${fator}`;
}

/**
 * Cenários conservador × com prova. É o "simular com e sem" que o rodapé do PDF
 * já pede. Existe em qualquer estado não confirmado.
 */
function montarCenarios({ estado, fatorNorma, fatorResidual, alternativas = [] }) {
  const paralelos = (alternativas || []).map((c) => ({
    artigo: c.artigo != null ? String(c.artigo) : null,
    artigoEnquadramento: c.artigoEnquadramento != null ? String(c.artigoEnquadramento) : null,
    artigoEfeito: c.artigoEfeito != null ? String(c.artigoEfeito) : null,
    efeito: c.efeito || null,
    dispositivo: c.dispositivo || null,
    anexo: c.anexo || null,
    item: c.item ?? null,
    camada: c.camada || null,
    fator: c.fator == null ? null : Number(c.fator),
    rotulo: c.rotulo || null,
    estado: c.estado || 'duvida',
  }));
  if (paralelos.length) {
    return { conservador: fatorResidual == null ? null : Number(fatorResidual), comProva: null, delta: null,
      alternativas: paralelos };
  }
  if (estados.calculavel(estado)) {
    return { conservador: null, comProva: null, delta: null, alternativas: [] };
  }
  const cons = fatorResidual == null ? null : Number(fatorResidual);
  const prova = fatorNorma == null ? null : Number(fatorNorma);
  return {
    conservador: cons,
    comProva: prova,
    delta: cons == null || prova == null ? null : round2((cons - prova) * 100) / 100,
    alternativas: [],
  };
}

/**
 * Monta uma parcela validada.
 *
 * @param {object} p
 * @param {number} p.valor          valor da parcela
 * @param {string} p.estado         um de estado.ORDEM
 * @param {object} p.norma          { artigo, dispositivo, anexo, item, camada }
 * @param {object} p.tratamento     { fatorNorma, rotulo, creditoAdquirente, segregacaoObrigatoria }
 * @param {object} p.justificativa  { exigencias[], ancoras[], derrotados[] }
 * @param {number} p.fatorResidual  fator da camada residual, para o cenário conservador
 */
function parcela(p) {
  const estado = estados.assertValido(p.estado);
  const fatorNorma = p.tratamento?.fatorNorma == null ? null : Number(p.tratamento.fatorNorma);

  // O fator aplicado vem da política (ver politica.js). `cravado` diz se é fato ou
  // cenário — e é isso que o selo do PDF e a guarda dos proibidos consultam.
  const aplicado = p.tratamento?.fator !== undefined
    ? (p.tratamento.fator == null ? null : Number(p.tratamento.fator))
    : (estados.calculavel(estado) ? fatorNorma : null);
  const cravado = p.tratamento?.cravado != null
    ? !!p.tratamento.cravado
    : estados.calculavel(estado);

  const out = {
    /** Identidade documental da parcela; permite reconciliar o resultado sem posição implícita. */
    unidade: p.unidade ? { ...p.unidade } : null,
    identificacaoOperacional: p.identificacaoOperacional
      ? { ...p.identificacaoOperacional } : null,
    valor: round2(p.valor),
    estado,
    tratamento: {
      /** o fator que a norma prevê — informativo, nunca aplicado sozinho */
      fatorNorma,
      /** o número que multiplica a base — cenário quando `cravado` é falso */
      fator: aplicado,
      /** fato consumado (true) ou cenário sujeito a prova (false) */
      cravado,
      rotulo: p.tratamento?.rotulo || null,
      creditoAdquirente: p.tratamento?.creditoAdquirente ?? null,
      segregacaoObrigatoria: !!p.tratamento?.segregacaoObrigatoria,
      efeito: p.tratamento?.efeito || null,
    },
    norma: {
      artigo: p.norma?.artigo != null ? String(p.norma.artigo) : null,
      artigoEnquadramento: p.norma?.artigoEnquadramento != null
        ? String(p.norma.artigoEnquadramento) : null,
      artigoEfeito: p.norma?.artigoEfeito != null ? String(p.norma.artigoEfeito) : null,
      dispositivo: p.norma?.dispositivo || null,
      anexo: p.norma?.anexo || null,
      item: p.norma?.item ?? null,
      camada: p.norma?.camada || null,
      vigencia: p.norma?.vigencia || null,
      escopoOperacional: p.norma?.escopoOperacional
        ? { familias: [...(p.norma.escopoOperacional.familias || [])] }
        : null,
    },
    justificativa: {
      exigencias: p.justificativa?.exigencias || [],
      ancoras: p.justificativa?.ancoras || [],
      derrotados: p.justificativa?.derrotados || [],
      orientacoes: p.justificativa?.orientacoes || [],
      teses: p.justificativa?.teses || [],
    },
    resultado: {
      aplicavel: estado !== 'excluido' && estado !== 'pendente',
      simulado: aplicado != null || !!p.cenariosAlternativos?.length,
      confirmado: estado === 'confirmado' && cravado,
    },
    cenarios: montarCenarios({
      estado,
      fatorNorma,
      fatorResidual: p.fatorResidual,
      alternativas: p.cenariosAlternativos,
    }),
  };
  out.chaveAgrupamento = chaveAgrupamento(out);

  // Invariante 1: o fator não vaza para o topo. Congelar impede acrescentá-lo depois.
  const proibidos = verificarProibidos(out);
  if (proibidos.length) {
    throw new Error(
      `MOTOR_LC214_RESULTADO_PROIBIDO: ${proibidos.join(', ')} — `
      + `art. ${out.norma.artigo || '?'} · estado ${out.estado}`
    );
  }
  return congelar(out);
}

/** Documento resolvido: parcelas + o que falta provar. */
function resolucao({ unidade, parcelas, provasPendentes, versaoBase, estudo = null }) {
  const ps = parcelas || [];
  if (!Array.isArray(ps)) throw new Error('MOTOR_LC214_PARCELAS_INVALIDAS');
  for (const [i, p] of ps.entries()) {
    estados.assertValido(p?.estado);
    if (!Number.isFinite(Number(p?.valor))) {
      throw new Error(`MOTOR_LC214_VALOR_PARCELA_INVALIDO: indice ${i}`);
    }
    if (p.chaveAgrupamento !== chaveAgrupamento(p)) {
      throw new Error(`MOTOR_LC214_CHAVE_AGRUPAMENTO_INCONSISTENTE: indice ${i}`);
    }
  }
  const idsItens = ps.map((p) => p?.unidade?.itemId).filter(Boolean).map(String);
  if (new Set(idsItens).size !== idsItens.length) {
    throw new Error('MOTOR_LC214_ITEM_DUPLICADO_NA_RESOLUCAO');
  }
  const out = {
    unidade: unidade || null,
    parcelas: ps,
    estado: estados.pior(ps.map((x) => x.estado)),
    provasPendentes: provasPendentes || [],
    versaoBase: versaoBase || null,
    /** metadados públicos enxutos; nunca fatos fiscais nem método interno */
    estudo: estudo || null,
    /** total por chave — já segregado por estado, nunca só por fator */
    totaisPorChave: ps.reduce((acc, x) => {
      acc[x.chaveAgrupamento] = round2((acc[x.chaveAgrupamento] || 0) + x.valor);
      return acc;
    }, {}),
  };
  if (Object.prototype.hasOwnProperty.call(out, 'fator')) {
    throw new Error('MOTOR_LC214_FATOR_NO_TOPO: o fator não pode existir fora da parcela.');
  }
  if (out.estudo) metadadosPublicos.validar(out.estudo);
  const totalParcelas = round2(ps.reduce((s, p) => s + Number(p.valor), 0));
  const totalGrupos = round2(Object.values(out.totaisPorChave).reduce((s, v) => s + Number(v), 0));
  if (totalParcelas !== totalGrupos) {
    throw new Error(
      `MOTOR_LC214_CONSERVACAO_VIOLADA: parcelas ${totalParcelas} != grupos ${totalGrupos}`
    );
  }
  if (out.estado !== estados.pior(ps.map((p) => p.estado))) {
    throw new Error('MOTOR_LC214_ESTADO_AGREGADO_INCONSISTENTE');
  }
  return congelar(out);
}

module.exports = { parcela, resolucao, chaveAgrupamento, montarCenarios, round2 };
