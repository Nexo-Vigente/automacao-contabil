/**
 * O reticulado de estados. Única transição permitida: **rebaixar**.
 *
 * Um estágio pode piorar o estado sem saber quem veio antes, e nunca promover. É essa
 * monotonicidade que torna impossível o defeito anterior, em que uma dúvida virava
 * benefício confirmado em algum ponto do caminho.
 */
'use strict';

/** Do mais forte ao mais fraco. Rebaixar = andar para a direita. */
const ORDEM = Object.freeze([
  'confirmado',    // toda exigência provada
  'condicionado',  // falta prova que o contador pode dar; o motor diz qual
  'duvida',        // evidência ambígua ou normas conflitantes no mesmo rank
  'pendente',      // falta dado básico para sequer avaliar
  'excluido',      // provado que não se aplica
]);

const RANK = new Map(ORDEM.map((e, i) => [e, i]));

/** Estados em que a lei foi satisfeita e o fator pode ser aplicado. */
const CALCULAVEIS = Object.freeze(['confirmado']);

function valido(estado) {
  return RANK.has(String(estado));
}

function assertValido(estado) {
  if (!valido(estado)) {
    throw new Error(`MOTOR_LC214_ESTADO_INVALIDO: "${estado}" — esperado um de [${ORDEM.join(', ')}]`);
  }
  return String(estado);
}

function rank(estado) {
  return RANK.get(assertValido(estado));
}

/**
 * Rebaixa `atual` para `novo` se `novo` for mais fraco. Nunca promove.
 * Promover é erro de programação e falha alto — não silencia.
 */
function rebaixar(atual, novo) {
  const a = rank(atual);
  const n = rank(novo);
  return n > a ? assertValido(novo) : assertValido(atual);
}

/** O pior de uma lista. Usado para dobrar parcelas num veredito de documento. */
function pior(estados) {
  const lista = (estados || []).filter(Boolean);
  if (!lista.length) return 'pendente';
  return lista.reduce((acc, e) => rebaixar(acc, e), ORDEM[0]);
}

/**
 * Guarda de monotonicidade. Chamada entre etapas: se o estado subiu, aborta.
 * `onde` entra na mensagem para o defeito nascer localizado.
 */
function assertNaoPromoveu(antes, depois, onde) {
  if (rank(depois) < rank(antes)) {
    throw new Error(
      `MOTOR_LC214_ESTADO_PROMOVIDO em ${onde}: "${antes}" → "${depois}". `
      + 'Estado só pode rebaixar.'
    );
  }
  return depois;
}

function calculavel(estado) {
  return CALCULAVEIS.includes(assertValido(estado));
}

/**
 * Dobra os veredictos das exigências de uma norma num estado.
 * Tabela pura — sem `if` de artigo, sem exceção por regime.
 */
function dobrarExigencias(veredictos) {
  const vs = veredictos || [];
  if (!vs.length) return null;   // sem exigência: quem decide é o status da base
  if (vs.some((v) => v.veredicto === 'refutado')) return 'excluido';
  if (vs.some((v) => v.veredicto === 'ambiguo')) return 'duvida';

  // Condição marcada `informativo` é RESSALVA, não porta: ela acompanha o card e
  // não muda o veredito que a auditoria já deu no mapa operacional.
  const ausentes = vs.filter((v) => v.veredicto === 'ausente' && v.na_ausencia !== 'informativo');
  if (!ausentes.length) return null;   // null = não opina; quem decide é o status da base

  return pior(ausentes.map((v) => v.na_ausencia || 'condicionado'));
}

module.exports = {
  ORDEM,
  CALCULAVEIS,
  valido,
  assertValido,
  rank,
  rebaixar,
  pior,
  assertNaoPromoveu,
  calculavel,
  dobrarExigencias,
};
