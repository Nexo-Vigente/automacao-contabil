/**
 * Folha de salários do PGDAS-D.
 * Manual PGDAS-D §8.2 · Serpro TRANSDECLARACAO11 folhasSalario[] { pa, valor }.
 *
 * FS12 = montante pago (pró-labore + encargos patronais + FGTS) nos 12 meses
 * imediatamente anteriores ao período de apuração. Reaproveita a janela de 12
 * meses e os helpers de PA já usados no RBT12 (pgdasReceitasOpcao).
 */
const {
  parsePa,
  paLabel,
  listar12MesesAntesPa,
  numOrZero,
  paDeData,
} = require('./pgdasReceitasOpcao');

/**
 * Normaliza uma linha de folha { pa, valor }.
 * @param {object} row - linha crua vinda do banco ou da UI.
 * @returns {{pa:number, valor:number}|null}
 */
function normalizarLinhaFolha(row) {
  const pa = parsePa(row?.pa);
  if (!pa) return null;
  return { pa, valor: numOrZero(row?.valor) };
}

/**
 * Normaliza e deduplica (por PA) uma lista de folhas.
 * @param {Array} linhas - lista crua de { pa, valor }.
 * @returns {Array<{pa:number, valor:number}>} ordenada por PA crescente.
 */
function normalizarLinhasFolha(linhas) {
  if (!Array.isArray(linhas)) return [];
  const map = new Map();
  for (const row of linhas) {
    const norm = normalizarLinhaFolha(row);
    if (norm) map.set(norm.pa, norm);
  }
  return [...map.values()].sort((a, b) => a.pa - b.pa);
}

/** As 12 competências de um ano-calendário (AAAA01..AAAA12). */
function listarMesesAno(ano) {
  const a = Number(String(ano || '').replace(/\D/g, '').slice(0, 4));
  if (!a || a < 1900 || a > 2999) return [];
  return Array.from({ length: 12 }, (_, i) => a * 100 + (i + 1));
}

/** Pró-labore aceito pelo eSocial em produção; recibo MOCK é simulação e não conta. */
function prolaboreTransmitido(row) {
  if (!['transmitido', 'fechado_receita'].includes(row?.status)) return false;
  return !String(row?.recibo || '').startsWith('MOCK');
}

/**
 * Mescla folhas salvas + sugestões numa lista qualquer de competências.
 * @param {object} params
 * @param {number[]} params.pas - competências (AAAAMM) a montar.
 * @param {Array} [params.linhasSalvas] - folhas já informadas.
 * @param {Object} [params.sugestoesPorPa] - { [pa]: { valor, transmitido } } do pró-labore
 *   (transmitido = só o que já foi aceito pelo eSocial; fonte 'esocial').
 * @returns {{linhas:Array, fs12:number, pas:number[]}}
 */
function montarFolhaPorPas({ pas = [], linhasSalvas = [], sugestoesPorPa = {} }) {
  const mapSalvas = new Map(
    normalizarLinhasFolha(linhasSalvas).map((l) => [l.pa, l])
  );

  const linhas = pas.map((pa) => {
    const salva = mapSalvas.get(pa);
    const sug = sugestoesPorPa[pa] || sugestoesPorPa[String(pa)] || null;
    // Pró-labore já transmitido ao eSocial é a folha oficial do mês. Entra sozinho e
    // prevalece sobre um valor salvo MENOR (ex.: R$ 0,00 salvo antes da transmissão). Valor
    // salvo maior é mantido — inclui salários/encargos que não passam pelo pró-labore.
    const transmitido = numOrZero(sug?.transmitido);
    if (transmitido > 0 && (!salva || salva.valor < transmitido)) {
      return { pa, valor: transmitido, fonte: 'esocial' };
    }
    if (salva) {
      return { pa, valor: salva.valor, fonte: 'salvo' };
    }
    return {
      pa,
      valor: numOrZero(sug?.valor),
      fonte: sug ? 'sugestao' : 'zero',
    };
  });

  const fs12 = linhas.reduce((s, l) => s + l.valor, 0);
  return { linhas, fs12: Math.round(fs12 * 100) / 100, pas };
}

/**
 * Mescla folhas salvas + sugestões nos 12 meses anteriores a um PA.
 * @param {object} params
 * @param {number|string} params.periodoApuracao - PA (AAAAMM).
 * @param {Array} [params.linhasSalvas] - folhas já informadas.
 * @param {Object} [params.sugestoesPorPa] - { [pa]: { valor } } sugeridas do 3D.
 * @returns {{linhas:Array, fs12:number, pas:number[]}}
 */
function montarFolha12Meses({ periodoApuracao, linhasSalvas = [], sugestoesPorPa = {} }) {
  return montarFolhaPorPas({
    pas: listar12MesesAntesPa(periodoApuracao),
    linhasSalvas,
    sugestoesPorPa,
  });
}

/**
 * Competências aceitas pelo TRANSDECLARACAO11.
 * Até 10/2026, atividades com Fator R enviam apenas a FS12 (12 meses anteriores).
 * Desde 11/2026, o Serpro exige também uma linha para o próprio PA declarado.
 *
 * Empresa em início de atividade só tem folha a partir do mês de abertura.
 * O Serpro recusa competência anterior à abertura ("Foi enviada folha de um período
 * desnecessário: MM/AAAA") — mesma regra do RBT12 (T4, `cortarAntesDe`). Por isso a
 * janela corta em `inicioAtividade` (AAAAMM ou data). Sem início informado, mantém os
 * 12 meses (empresa com ≥ 12 meses de atividade).
 * @param {number|string} periodoApuracao - PA (AAAAMM).
 * @param {object} [opts]
 * @param {number|string|Date|null} [opts.inicioAtividade] - início de atividade.
 * @returns {number[]}
 */
function listarCompetenciasFolhaDeclaracao(periodoApuracao, { inicioAtividade = null } = {}) {
  const pa = parsePa(periodoApuracao);
  if (!pa) return [];
  const corte = paInicioAtividade(inicioAtividade);
  const anteriores = listar12MesesAntesPa(pa).filter((p) => !corte || p >= corte);
  return pa >= 202611 ? [...anteriores, pa] : anteriores;
}

/** Início de atividade em AAAAMM (aceita AAAAMM, 'AAAA-MM-DD' ou Date). */
function paInicioAtividade(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d{6}$/.test(String(v))) return parsePa(v);
  return paDeData(v);
}

function montarFolhaDeclaracao({ periodoApuracao, linhasSalvas = [], sugestoesPorPa = {}, inicioAtividade = null }) {
  return montarFolhaPorPas({
    pas: listarCompetenciasFolhaDeclaracao(periodoApuracao, { inicioAtividade }),
    linhasSalvas,
    sugestoesPorPa,
  });
}

module.exports = {
  parsePa,
  paLabel,
  listar12MesesAntesPa,
  listarMesesAno,
  numOrZero,
  normalizarLinhaFolha,
  normalizarLinhasFolha,
  montarFolhaPorPas,
  montarFolha12Meses,
  listarCompetenciasFolhaDeclaracao,
  paInicioAtividade,
  montarFolhaDeclaracao,
  prolaboreTransmitido,
};
