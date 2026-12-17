/**
 * Exclusão escopada — o conserto estrutural do bug do NCM 07108000.
 *
 * No motor anterior, a exclusão era **global**: `hitNcm` fazia
 * `if (mesmos.some(x => x.excluido)) return null` sobre acertos de artigos
 * DIFERENTES que compartilhavam o mesmo prefixo. Resultado medido:
 *
 *   art 148 · anexo XV  · item 2  · excluído        ← a exclusão
 *   art 135 · anexo VII · item 14 · fator 0,4       ← morria junto
 *   art 138 · anexo IX  · item 10 · fator 0,4       ← morria junto
 *
 * O item saía tributado cheio, rotulado "art. 16 residual" — indistinguível de
 * "a lei nunca falou dele".
 *
 * Aqui a exclusão é **predicado local do candidato**: só se aplica quando artigo,
 * anexo e item coincidem com o escopo declarado. É estruturalmente impossível um
 * artigo anular outro.
 */
'use strict';

const { Passo } = require('../contratos-internos');

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

/** O escopo da exclusão cobre esta norma? Artigo obrigatório; anexo e item afinam. */
function escopoAlcanca(escopo, norma) {
  if (!escopo || !norma) return false;
  if (String(escopo.artigo) !== String(norma.artigo)) return false;
  if (escopo.anexo != null && String(escopo.anexo) !== String(norma.anexo)) return false;
  if (escopo.item != null && String(escopo.item) !== String(norma.item)) return false;
  return true;
}

/** O valor do fato casa com algum valor listado na exclusão? */
function valorCasa(exclusao, valor) {
  const alvo = String(valor == null ? '' : valor);
  if (!alvo) return false;
  const lista = exclusao.valores || [];
  if (exclusao.tipo === 'ncm' || exclusao.tipo === 'nbs' || exclusao.tipo === 'cnae') {
    const d = digitos(alvo);
    return lista.some((v) => {
      const p = digitos(v);
      return p && d.startsWith(p);
    });
  }
  return lista.some((v) => String(v) === alvo);
}

/**
 * Aplica as exclusões de um candidato **sobre ele mesmo**.
 * Devolve `{ excluido, motivo }`. Nunca olha para outros candidatos.
 */
function avaliarCandidato(candidato, valoresPorTipo) {
  const contradicoes = [];
  const norma = candidato?.norma;
  const ancoras = candidato?.ancoras?.length ? candidato.ancoras : (norma?.ancoras || []);

  /**
   * O valor também ENTRA neste artigo?
   *
   * Dois casos, ambos medidos na base real:
   *
   *  - incisos distintos → a exclusão é de outra hipótese. O CNAE da advocacia
   *    entra pelo inciso II do art. 127 e consta excluído no XV, que trata de
   *    outra profissão. A exclusão não é sobre ele.
   *
   *  - sem inciso dos dois lados → a auditoria listou o mesmo CNAE como `entra` e
   *    como `excluido` no mesmo artigo (ocorre no art. 252, imóveis). Isso é
   *    contradição da fonte, não exclusão: derrubar o candidato apagaria um
   *    benefício que a própria base concede. O certo é manter e sinalizar dúvida.
   */
  const entradasDoValor = (exc, valor) => ancoras.filter((a) => a.tipo === exc.tipo
    && String(a.valor) === String(valor));

  /** Entrou por OUTRO inciso → hipótese diferente. Não é contradição, é escopo. */
  const entrouPorOutroInciso = (exc, valor) => {
    if (exc.escopo.inciso == null) return false;
    return entradasDoValor(exc, valor)
      .some((a) => a.inciso != null && String(a.inciso) !== String(exc.escopo.inciso));
  };

  /** Entra e exclui no MESMO escopo → a fonte se contradiz. */
  const contradiz = (exc, valor) => {
    if (exc.escopo.inciso != null) {
      return entradasDoValor(exc, valor)
        .some((a) => String(a.inciso ?? '') === String(exc.escopo.inciso));
    }
    return entradasDoValor(exc, valor).length > 0;
  };

  for (const exc of norma?.exclusoes || []) {
    if (!escopoAlcanca(exc.escopo, norma)) continue;   // exclusão de outro nó: não é minha
    const valores = valoresPorTipo?.[exc.tipo] || [];
    for (const v of valores) {
      if (!valorCasa(exc, v)) continue;
      // Outro inciso: a exclusão simplesmente não fala deste caso.
      if (entrouPorOutroInciso(exc, v)) continue;
      if (contradiz(exc, v)) {
        // Contradição da fonte: entra e exclui o mesmo valor. Mantém o candidato,
        // mas registra — o resolvedor rebaixa para dúvida.
        contradicoes.push({ tipo: exc.tipo, valor: v, escopo: exc.escopo });
        continue;
      }
      {
        return {
          excluido: true,
          motivo: exc.motivo
            || `${exc.tipo} ${v} consta na exclusão do art. ${exc.escopo.artigo}`
               + (exc.escopo.anexo ? ` · anexo ${exc.escopo.anexo}` : '')
               + (exc.escopo.item != null ? ` · item ${exc.escopo.item}` : ''),
          escopo: exc.escopo,
          valor: v,
        };
      }
    }
  }
  return { excluido: false, motivo: null, contradicoes };
}

/**
 * Roda a exclusão sobre a lista inteira de candidatos, um a um.
 *
 * Invariante de conservação: `vivos.length + descartados.length` é sempre igual ao
 * total de entrada. Descartar exige registrar o porquê — nada some em silêncio.
 */
function aplicar(candidatos, valoresPorTipo, trace = []) {
  const vivos = [];
  const descartados = [];

  for (const c of candidatos || []) {
    const r = avaliarCandidato(c, valoresPorTipo);
    if (!r.excluido) {
      if (r.contradicoes?.length) {
        c.contradicoes = r.contradicoes;
        trace.push(Passo({
          etapa: 'exclusao',
          acao: 'contradicao_na_fonte',
          alvo: c.norma.id,
          detalhe: r.contradicoes
            .map((x) => `${x.tipo} ${x.valor} consta como entra E como excluído no art. ${x.escopo.artigo}`)
            .join(' · '),
          fonte: c.norma.origem,
        }));
      }
      vivos.push(c);
      continue;
    }
    c.descartadoPor = { etapa: 'exclusao', motivo: r.motivo, escopo: r.escopo };
    descartados.push(c);
    trace.push(Passo({
      etapa: 'exclusao',
      acao: 'descartar_candidato',
      alvo: c.norma.id,
      detalhe: r.motivo,
      fonte: c.norma.origem,
    }));
  }

  const total = (candidatos || []).length;
  if (vivos.length + descartados.length !== total) {
    throw new Error(
      `MOTOR_LC214_CONSERVACAO_QUEBRADA em exclusao: `
      + `${vivos.length} vivos + ${descartados.length} descartados ≠ ${total} entradas`
    );
  }
  return { vivos, descartados };
}

module.exports = { aplicar, avaliarCandidato, escopoAlcanca, valorCasa };
