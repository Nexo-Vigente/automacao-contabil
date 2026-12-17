/**
 * Avaliação: exigência × fatos → veredicto.
 *
 * Quatro veredictos: `provado`, `refutado`, `ausente`, `ambiguo`.
 *
 * A regra que sustenta o motor inteiro: **ausência de informação é `ausente`, nunca
 * `refutado`**. Não saber não é o mesmo que não ocorrer. Foi confundir os dois que
 * fez o motor anterior tratar gate não verificado como gate satisfeito.
 */
'use strict';

const estado = require('./estado');
const { OPERADORES } = require('../contratos-internos');
const { documentoQueProva } = require('../fatos/coletor');

const FORCA_RANK = { prova: 3, indicio: 2, declaracao: 1 };

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

function forcaSuficiente(fato, minima) {
  return (FORCA_RANK[fato.forca] || 0) >= (FORCA_RANK[minima] || 0);
}

/** Pedido de prova, montado a partir da exigência e do vocabulário. */
function pedidoDeProva(exigencia) {
  const p = exigencia.prova_que_resolve || {};
  const tipoFato = exigencia.proposicao?.fato;
  return {
    exigenciaId: exigencia.id,
    documento: p.documento || (tipoFato ? documentoQueProva(tipoFato) : null),
    pergunta: p.pergunta || exigencia.rotulo,
    quem: p.quem || 'contador',
    artigo: exigencia.fonte?.artigo || null,
    dispositivo: exigencia.fonte?.dispositivo || null,
  };
}

function resultado(veredicto, exigencia, { fatosUsados = [], motivo = null } = {}) {
  return {
    id: exigencia.id,
    rotulo: exigencia.rotulo,
    // Texto editorial específico do item auditado. O rótulo é curto por
    // definição e não pode substituir ressalvas materiais na saída pública.
    textoPublico: exigencia?.prova_que_resolve?.texto_publico || null,
    veredicto,
    na_ausencia: exigencia.na_ausencia,
    natureza: exigencia.natureza,
    fonte: exigencia.fonte,
    fatosUsados: fatosUsados.map((f) => ({ tipo: f.tipo, valor: f.valor, forca: f.forca, ref: f.ref })),
    motivo,
    provaFaltante: veredicto === 'ausente' ? pedidoDeProva(exigencia) : null,
  };
}

/** Aplica o operador sobre um valor concreto. Devolve boolean ou null (não decide). */
function aplicarOperador(operador, valorFato, alvo) {
  switch (operador) {
    // Fato booleano já É a resposta: `socio_pessoa_juridica: false` significa
    // "verificado, não existe" — não "campo vazio". Confundir os dois faria
    // `existe` devolver true para uma negativa comprovada.
    case 'existe':
      if (typeof valorFato === 'boolean') return valorFato;
      return valorFato !== null && valorFato !== undefined && valorFato !== '';
    case 'inexiste':
      if (typeof valorFato === 'boolean') return !valorFato;
      return valorFato === null || valorFato === undefined || valorFato === '';
    case 'igual': return String(valorFato) === String(alvo);
    case 'em_lista': return (alvo || []).some((a) => String(a) === String(valorFato));
    case 'prefixo_em': {
      const d = digitos(valorFato);
      return (alvo || []).some((a) => { const p = digitos(a); return p && d.startsWith(p); });
    }
    case 'entre': {
      const n = Number(valorFato);
      if (!Number.isFinite(n) || !Array.isArray(alvo) || alvo.length < 2) return null;
      return n >= Number(alvo[0]) && n <= Number(alvo[1]);
    }
    case 'contem_texto':
      return String(valorFato || '').toLowerCase().includes(String(alvo || '').toLowerCase());
    default: return null;
  }
}

/**
 * Avalia uma exigência contra o conjunto de fatos.
 */
function avaliarExigencia(exigencia, factSet) {
  const prop = exigencia.proposicao;

  // Sem proposição, ou proposição manual: só o contador responde. Sempre ausente.
  if (!prop || prop.operador === 'manual') {
    return resultado('ausente', exigencia, {
      motivo: 'exigência de verificação manual — depende de documento do contribuinte',
    });
  }

  if (!OPERADORES.includes(prop.operador)) {
    throw new Error(`MOTOR_LC214_OPERADOR_INVALIDO: "${prop.operador}" em ${exigencia.id}`);
  }

  const tipoFato = prop.fato;
  if (!tipoFato) {
    return resultado('ausente', exigencia, { motivo: 'proposição sem tipo de fato declarado' });
  }

  const fatos = factSet.obter(tipoFato);
  if (!fatos.length) {
    return resultado('ausente', exigencia, {
      motivo: `fato "${tipoFato}" não coletado nesta operação`,
    });
  }

  // Força insuficiente: o fato existe, mas não prova o que a lei exige.
  const suficientes = fatos.filter((f) => forcaSuficiente(f, exigencia.forca_minima));
  if (!suficientes.length) {
    const melhor = fatos[0];
    return resultado('ausente', exigencia, {
      fatosUsados: fatos,
      motivo: `fato "${tipoFato}" disponível como ${melhor.forca}, mas a exigência pede ${exigencia.forca_minima}`,
    });
  }

  // Conflito entre fatos do mesmo tipo: o motor não escolhe.
  const decisoes = suficientes.map((f) => aplicarOperador(prop.operador, f.valor, prop.valor));
  const validas = decisoes.filter((d) => d !== null);
  if (!validas.length) {
    return resultado('ausente', exigencia, {
      fatosUsados: suficientes,
      motivo: 'operador não pôde ser aplicado aos valores disponíveis',
    });
  }
  if (new Set(validas).size > 1) {
    return resultado('ambiguo', exigencia, {
      fatosUsados: suficientes,
      motivo: `fatos de "${tipoFato}" conflitam entre si`,
    });
  }

  return validas[0]
    ? resultado('provado', exigencia, { fatosUsados: suficientes })
    : resultado('refutado', exigencia, {
      fatosUsados: suficientes,
      motivo: `a operação não satisfaz "${exigencia.rotulo}"`,
    });
}

/**
 * Avalia TODAS as exigências, sem short-circuit.
 *
 * O PDF precisa mostrar as seis condições do art. 127 — inclusive as satisfeitas.
 * Parar na primeira falha economizaria ciclos e destruiria a explicação.
 */
function avaliarTodas(exigencias, factSet) {
  const veredictos = (exigencias || []).map((e) => avaliarExigencia(e, factSet));
  return { veredictos, estado: estado.dobrarExigencias(veredictos) };
}

/** Pedidos de prova únicos, agrupados por documento — o checklist do contador. */
function pedidosDeProva(veredictos) {
  const porDoc = new Map();
  for (const v of veredictos || []) {
    if (!v.provaFaltante) continue;
    const chave = v.provaFaltante.documento || v.provaFaltante.pergunta;
    if (!porDoc.has(chave)) {
      porDoc.set(chave, { ...v.provaFaltante, exigencias: [] });
    }
    porDoc.get(chave).exigencias.push(v.id);
  }
  return [...porDoc.values()];
}

module.exports = { avaliarExigencia, avaliarTodas, pedidosDeProva, aplicarOperador, forcaSuficiente };
