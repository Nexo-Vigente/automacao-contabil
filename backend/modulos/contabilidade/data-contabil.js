/**
 * Fronteira de data do módulo contábil — tradução única banco → motor.
 *
 * O driver `pg` devolve coluna `DATE` como **objeto Date** (meia-noite local),
 * não como texto. O motor contábil (subledger, estoque, ciclos, governança)
 * trabalha com texto ISO `YYYY-MM-DD`. Sem tradução na porta de entrada,
 * `String(dateObj).slice(0, 10)` produz `"Sat Aug 15"` — que reprova validação,
 * derruba importação inteira ou, pior, ordena movimento por nome de dia da
 * semana e entrega CMV errado sem bloqueio.
 *
 * Regra: **toda data que entra no motor passa por aqui.** Nenhum arquivo do
 * módulo deve interpretar data por conta própria.
 *
 * Módulo puro: sem acesso a banco, para poder ser usado pelos motores
 * (`estoque.motor.js`, `match-score.js`) sem arrastar dependência de conexão.
 */

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Converte objeto Date em ISO usando os componentes **locais**.
 * O parser de `DATE` do pg cria a data na meia-noite local; ler de volta com
 * `toISOString()` desloca um dia em fuso a leste de UTC. Componente local é o
 * inverso exato do que o driver montou, em qualquer fuso.
 */
function isoDeDate(valor) {
  const ano = valor.getFullYear();
  const mes = String(valor.getMonth() + 1).padStart(2, '0');
  const dia = String(valor.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/**
 * Normaliza qualquer origem de data para `YYYY-MM-DD`.
 * Aceita Date (driver), texto ISO com ou sem hora, e texto que o `Date` saiba
 * interpretar. Devolve `null` quando não há data confiável — nunca inventa.
 * @param {Date|string|null|undefined} valor
 * @returns {string|null}
 */
function dataIso(valor) {
  if (valor == null || valor === '') return null;
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : isoDeDate(valor);
  }
  const texto = String(valor).trim();
  if (!texto) return null;
  // Texto já ISO: fatiar direto. `new Date('2026-08-15')` seria lido como UTC
  // e voltaria um dia atrás em fuso negativo (o nosso).
  if (ISO.test(texto)) return texto.slice(0, 10);
  const convertido = new Date(texto);
  return Number.isNaN(convertido.getTime()) ? null : isoDeDate(convertido);
}

/**
 * Igual a `dataIso`, mas obrigatória: lança com o nome do campo quando ausente
 * ou irreconhecível. Usar em validação de entrada do motor.
 * @param {Date|string} valor
 * @param {string} campo Nome exibido no erro (ex.: 'Data de emissão')
 * @returns {string}
 */
function exigirDataIso(valor, campo = 'Data') {
  const iso = dataIso(valor);
  if (!iso) throw new Error(`${campo} inválida.`);
  return iso;
}

/**
 * Competência `YYYYMM` a partir de qualquer origem de data.
 * @returns {string|null}
 */
function competenciaDeData(valor) {
  const iso = dataIso(valor);
  return iso ? `${iso.slice(0, 4)}${iso.slice(5, 7)}` : null;
}

/**
 * Instante UTC (ms) do dia da data, para diferença em dias sem efeito de fuso.
 * @returns {number|null}
 */
function tempoUtcDaData(valor) {
  const iso = dataIso(valor);
  if (!iso) return null;
  const tempo = Date.parse(`${iso}T00:00:00.000Z`);
  return Number.isNaN(tempo) ? null : tempo;
}

/**
 * Diferença absoluta em dias entre duas datas. `null` se alguma não resolver.
 * @returns {number|null}
 */
function diferencaEmDias(a, b) {
  const inicio = tempoUtcDaData(a);
  const fim = tempoUtcDaData(b);
  if (inicio == null || fim == null) return null;
  return Math.round(Math.abs(fim - inicio) / 86400000);
}

/**
 * Normaliza campos de data de uma linha vinda do banco, na saída do `SELECT`.
 * Este é o ponto preferido: a linha entra no motor já em texto ISO e nenhum
 * consumidor precisa adivinhar formato.
 * @param {object} linha Linha do driver (não é mutada)
 * @param {string[]} campos Nomes das colunas de data
 * @returns {object} Cópia rasa com os campos convertidos
 */
function normalizarDatasDaLinha(linha, campos = []) {
  if (!linha || typeof linha !== 'object') return linha;
  const saida = { ...linha };
  for (const campo of campos) {
    if (campo in saida) saida[campo] = dataIso(saida[campo]);
  }
  return saida;
}

module.exports = {
  dataIso,
  exigirDataIso,
  competenciaDeData,
  tempoUtcDaData,
  diferencaEmDias,
  normalizarDatasDaLinha,
};
