/**
 * Constituição do motor — lida de `operacoes_mercantis/catalogo_operacional.json`.
 *
 * Este arquivo NÃO decide política tributária. Ele lê a política que a auditoria já
 * declarou: quais evidências concedem direito (nenhuma, isoladamente), em que ordem os
 * tratamentos se sobrepõem, e quais resultados são proibidos.
 *
 * Regra de ouro do módulo: nenhum número de artigo aparece aqui, nem em qualquer arquivo
 * de `nucleo/`. Artigo é dado. Ver `_test-motor-sem-artigo.js`.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const CAMINHO = path.join(
  __dirname, '..', '..', '..', 'data', 'auditoria_fiscal', 'V3', 'operacoes_mercantis', 'catalogo_operacional.json'
);

/** Peso jurídico de cada evidência. Nenhuma concede direito sozinha. */
const PESO_EVIDENCIA = Object.freeze({
  concede_direito: 'concede_direito',
  necessaria_nao_suficiente: 'necessaria_nao_suficiente',
  indicio: 'indicio',
});

let cache = null;

function ler() {
  if (!fs.existsSync(CAMINHO)) {
    throw new Error(`MOTOR_LC214_CONSTITUICAO_AUSENTE: ${CAMINHO}`);
  }
  const doc = JSON.parse(fs.readFileSync(CAMINHO, 'utf8'));
  const status = doc?.metadata?.status_auditoria || '';
  if (!/^auditado(?:_|$)/.test(status)) {
    throw new Error(`MOTOR_LC214_CONSTITUICAO_NAO_AUDITADA: ${status || 'sem status'}`);
  }
  const ordem = Array.isArray(doc.ordem_avaliacao) ? doc.ordem_avaliacao : [];
  if (!ordem.length) throw new Error('MOTOR_LC214_SEM_ORDEM_AVALIACAO');
  return doc;
}

/**
 * Classifica um princípio textual do catálogo no peso que ele confere.
 * O catálogo escreve em prosa curta e estável ("...nao_concede_direito").
 */
function pesoDoPrincipio(texto) {
  const t = String(texto || '').toLowerCase();
  if (t.includes('nao_concede_direito')) return PESO_EVIDENCIA.indicio;
  if (t.includes('necessaria_mas_nao_suficiente')) return PESO_EVIDENCIA.necessaria_nao_suficiente;
  return PESO_EVIDENCIA.indicio;
}

function construir() {
  const doc = ler();
  const ordem = doc.ordem_avaliacao.map(String);

  /** camada → posição. Menor vence. É daqui que sai toda a precedência. */
  const rankPorCamada = new Map(ordem.map((c, i) => [c, i]));

  /** Peso de cada evidência, declarado nos princípios. */
  const pesos = {};
  for (const [chave, texto] of Object.entries(doc.principios || {})) {
    if (typeof texto !== 'string') continue;
    if (!/concede_direito|suficiente/.test(texto)) continue;
    pesos[chave] = pesoDoPrincipio(texto);
  }

  const proibidos = (doc.resultado_proibido || []).map(String);
  const permitidos = (doc.resultado_permitido || []).map(String);

  return Object.freeze({
    versao: doc.versao || null,
    ordemAvaliacao: Object.freeze(ordem),
    rankPorCamada,
    pesoEvidencia: Object.freeze(pesos),
    resultadoPermitido: Object.freeze(permitidos),
    resultadoProibido: Object.freeze(proibidos),
    principios: Object.freeze({ ...doc.principios }),
    regrasOperacionais: Object.freeze(doc.regras || []),
    /** Toda triagem por código produz candidato, nunca confirmação. */
    triagemConfirma: permitidos.includes('confirmado'),
  });
}

function constituicao() {
  if (!cache) cache = construir();
  return cache;
}

function limparCache() { cache = null; }

/**
 * Rank de precedência de uma camada. Camada desconhecida é erro, não `else`:
 * é assim que uma regra nova com `tipo` não mapeado quebra o CI em vez de virar `if`.
 */
function rankDaCamada(camada) {
  const c = constituicao();
  const r = c.rankPorCamada.get(String(camada || ''));
  if (r == null) {
    throw new Error(
      `MOTOR_LC214_CAMADA_DESCONHECIDA: "${camada}" — `
      + `esperado uma de [${c.ordemAvaliacao.join(', ')}]`
    );
  }
  return r;
}

/** A camada de menor rank existente é a mais forte; a maior é o residual. */
function camadaResidual() {
  const c = constituicao();
  return c.ordemAvaliacao[c.ordemAvaliacao.length - 1];
}

/**
 * Guarda executável dos `resultado_proibido`. Chamada pelo contrato antes de devolver
 * qualquer parcela: se o motor produzir um dos resultados que a auditoria proibiu, ele
 * falha alto em vez de entregar.
 */
function verificarProibidos(parcela) {
  const c = constituicao();
  const erros = [];
  const temFator = parcela?.tratamento?.fator != null;
  const beneficio = temFator && Number(parcela.tratamento.fator) < 1;
  // O proibido é CRAVAR sem gate — simular com ressalva é legítimo e é o que o PDF
  // sempre fez. `resultado_permitido` do catálogo inclui `duvida`.
  const cravado = parcela?.tratamento?.cravado === true;

  if (beneficio && cravado) {
    const ancoras = parcela?.justificativa?.ancoras || [];

    /**
     * O proibido é o MOTOR concluir benefício de um casamento de código.
     *
     * Quando a âncora carrega o status que a auditoria deu (`entra` / `duvida`),
     * quem decidiu não foi o motor: foi um humano lendo a lei e classificando
     * aquele código naquele artigo. Honrar esse veredito não é inferir por CNAE —
     * é usar a base auditada, que é a razão de o motor existir.
     *
     * Sem status auditado, a proibição vale integralmente.
     */
    const AUDITADO = new Set(['entra', 'duvida']);
    const temVeredito = ancoras.some((a) => AUDITADO.has(String(a.origem || '')));
    if (temVeredito) return erros;

    const soCnae = ancoras.length > 0 && ancoras.every((a) => a.tipo === 'cnae');
    const soNcm = ancoras.length > 0 && ancoras.every((a) => a.tipo === 'ncm');
    const gates = parcela?.justificativa?.exigencias || [];
    const gateAberto = gates.some((g) => g.veredicto !== 'provado'
      && g.na_ausencia !== 'informativo');

    if (soCnae && c.resultadoProibido.includes('beneficio_confirmado_por_CNAE')) {
      erros.push('beneficio_confirmado_por_CNAE');
    }
    if (soNcm && c.resultadoProibido.includes('beneficio_confirmado_por_NCM_isolado')) {
      erros.push('beneficio_confirmado_por_NCM_isolado');
    }
    if (gateAberto && c.resultadoProibido.includes('calculo_sem_gate_documental')) {
      erros.push('calculo_sem_gate_documental');
    }
  }
  return erros;
}

module.exports = {
  CAMINHO,
  PESO_EVIDENCIA,
  constituicao,
  limparCache,
  rankDaCamada,
  camadaResidual,
  verificarProibidos,
};
