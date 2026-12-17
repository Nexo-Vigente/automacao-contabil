/**
 * Índices de triagem. Apontam para `Norma` — **nunca para fator**.
 *
 * A constituição da auditoria é explícita:
 *   cnae → evidencia_de_atividade_nao_concede_direito
 *   ncm  → evidencia_de_triagem_nao_concede_direito
 *
 * Por isso a busca aqui devolve **candidatos**, com a âncora que os trouxe. Quem
 * decide é `nucleo/`, depois de avaliar as exigências. Um índice que devolvesse
 * fator reintroduziria o defeito anterior.
 */
'use strict';

const { Ancora } = require('../contratos-internos');

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

function compativelComFamilia(norma, ancora, familia) {
  if (!familia) return true; // fotografia cadastral: não representa operação fiscal
  const familiasAncora = ancora?.familiasOperacionais;
  const familiasNorma = norma?.escopoOperacional?.familias;
  return (!familiasAncora || familiasAncora.includes(familia))
    && (!familiasNorma || familiasNorma.includes(familia));
}

/** NBS da lei tem 8 dígitos; notas às vezes trazem 7. */
function normalizarNbs(v) {
  const d = digitos(v);
  if (!d) return null;
  return d.length === 7 ? `${d}0` : d;
}

/**
 * Índice por prefixo. Guarda por comprimento para a busca casar do mais específico
 * ao mais genérico — um NCM de 8 dígitos precisa achar tanto a regra de 8 quanto a
 * de 4, e a precedência decide depois qual vence.
 */
function criarIndicePrefixo() {
  const porComprimento = new Map();
  return {
    inserir(valor, entrada) {
      const d = digitos(valor);
      if (!d) return;
      if (!porComprimento.has(d.length)) porComprimento.set(d.length, new Map());
      const m = porComprimento.get(d.length);
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(entrada);
    },
    /** Todos os acertos, do prefixo mais longo ao mais curto. */
    buscar(valor) {
      const d = digitos(valor);
      if (!d) return [];
      const out = [];
      const comps = [...porComprimento.keys()].sort((a, b) => b - a);
      for (const len of comps) {
        if (len > d.length) continue;
        const hits = porComprimento.get(len).get(d.slice(0, len));
        if (hits) out.push(...hits.map((h) => ({ ...h, precisao: len })));
      }
      return out;
    },
    get tamanho() {
      let n = 0;
      for (const m of porComprimento.values()) for (const arr of m.values()) n += arr.length;
      return n;
    },
  };
}

/** Índice exato (CNAE de 7 dígitos). */
function criarIndiceExato() {
  const m = new Map();
  return {
    inserir(valor, entrada) {
      const d = digitos(valor);
      if (!d) return;
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(entrada);
    },
    buscar(valor) {
      const d = digitos(valor);
      if (!d) return [];
      return (m.get(d) || []).map((h) => ({ ...h, precisao: d.length }));
    },
    get tamanho() {
      let n = 0;
      for (const arr of m.values()) n += arr.length;
      return n;
    },
  };
}

/** Monta os índices a partir das normas compiladas. */
function construir(normas) {
  const ncm = criarIndicePrefixo();
  const nbs = criarIndicePrefixo();
  const cnae = criarIndiceExato();
  const codigoServico = criarIndiceExato();
  const itemLc116 = criarIndiceExato();
  const cClassTrib = criarIndiceExato();

  for (const norma of normas || []) {
    for (const a of norma.ancoras || []) {
      const entrada = {
        norma, ancoraTipo: a.tipo, ancoraValor: a.valor,
        ancoraOrigem: a.origem, ancoraInciso: a.inciso,
        ancoraFamiliasOperacionais: a.familiasOperacionais,
      };
      if (a.tipo === 'ncm') ncm.inserir(a.valor, entrada);
      else if (a.tipo === 'nbs') nbs.inserir(normalizarNbs(a.valor), entrada);
      else if (a.tipo === 'cnae') cnae.inserir(a.valor, entrada);
      else if (a.tipo === 'codigo_servico') codigoServico.inserir(a.valor, entrada);
      else if (a.tipo === 'item_lc116') itemLc116.inserir(a.valor, entrada);
      else if (a.tipo === 'cclasstrib') cClassTrib.inserir(a.valor, entrada);
    }
  }

  /** A norma residual — o "sem redutor de atividade". Vem de dado, não de `else`. */
  const residuais = (normas || []).filter((n) => n.camada === 'regra_geral_residual');

  return Object.freeze({
    ncm, nbs, cnae, codigoServico, itemLc116, cClassTrib, residuais: Object.freeze(residuais),
    tamanhos: Object.freeze({
      ncm: ncm.tamanho,
      nbs: nbs.tamanho,
      cnae: cnae.tamanho,
      codigo_servico: codigoServico.tamanho,
      item_lc116: itemLc116.tamanho,
      cclasstrib: cClassTrib.tamanho,
    }),
  });
}

/**
 * Triagem: dado o que se sabe da operação, devolve candidatos com a âncora que os
 * trouxe. Cada âncora sai com `papel: 'propoe'` — nenhuma confirma.
 */
function triar(indices, {
  ncm, nbs, cnae, codigo_servico: codigoServico, item_lc116: itemLc116,
  cclasstrib: cClassTrib, familia_operacao: familiaOperacao,
} = {}) {
  const achados = new Map();   // normaId → { norma, ancoras[] }

  const juntar = (hits, tipo) => {
    for (const h of hits) {
      const escopoAncora = { familiasOperacionais: h.ancoraFamiliasOperacionais };
      if (!compativelComFamilia(h.norma, escopoAncora, familiaOperacao)) continue;
      const id = h.norma.id;
      if (!achados.has(id)) achados.set(id, { norma: h.norma, ancoras: [] });
      achados.get(id).ancoras.push(Ancora({
        tipo,
        valor: h.ancoraValor,
        papel: 'propoe',
        precisao: h.precisao,
        origem: h.ancoraOrigem,
        // O inciso precisa sobreviver até a exclusão: é ele que distingue
        // "entrou pelo inciso II" de "excluído no inciso XV".
        inciso: h.ancoraInciso,
        familiasOperacionais: h.ancoraFamiliasOperacionais,
      }));
    }
  };

  if (ncm) juntar(indices.ncm.buscar(ncm), 'ncm');
  if (nbs) juntar(indices.nbs.buscar(normalizarNbs(nbs)), 'nbs');
  if (cnae) juntar(indices.cnae.buscar(cnae), 'cnae');
  if (codigoServico) juntar(indices.codigoServico.buscar(codigoServico), 'codigo_servico');
  if (itemLc116) juntar(indices.itemLc116.buscar(itemLc116), 'item_lc116');
  if (cClassTrib) juntar(indices.cClassTrib.buscar(cClassTrib), 'cclasstrib');

  return [...achados.values()];
}

module.exports = {
  construir, triar, normalizarNbs, criarIndicePrefixo, criarIndiceExato,
  compativelComFamilia,
};
