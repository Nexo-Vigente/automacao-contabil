/**
 * Precedência jurídica — quem vence quando várias normas alcançam a mesma operação.
 *
 * A ordem operacional NÃO está aqui. Está em
 * `operacoes_mercantis/catalogo_operacional.json`, escrita pela auditoria.
 * Antes dela, o art. 7º-A resolve institutos concorrentes na mesma operação:
 * alíquota zero > suspensão convertida em zero > isenção > diferimento > redução;
 * entre reduções, prevalece a maior, sem cumulação quando não houver previsão expressa.
 *
 *   0. regime_especifico_da_operacao
 *   1. imunidade_ou_aliquota_zero
 *   2. reducao_por_item_servico_ou_destinatario
 *   3. credito_presumido_por_aquisicao
 *   4. regra_geral_residual                   ← só depois de excluir os específicos
 *
 * Este arquivo apenas ordena por essa lista. Não conhece artigo nem regime — camada
 * desconhecida quebra alto, e é assim que uma regra nova entra sem virar `if`.
 */
'use strict';

const { rankDaCamada, camadaResidual } = require('../constituicao');
const { Passo } = require('../contratos-internos');
const TAXONOMIA = require('../fonte/camadas.json');

const ORDEM_ART7A = Object.freeze(TAXONOMIA.artigo_7a?.ordem_efeitos || []);
const ANCORAS_ITEM_DOCUMENTADO = new Set([
  'ncm',
  'nbs',
  'codigo_servico',
  'item_lc116',
  'cclasstrib',
]);

function efeitoArt7A(candidato) {
  const tipo = String(candidato?.norma?.efeito?.tipo || '');
  const ordem = ORDEM_ART7A.indexOf(tipo);
  if (ordem < 0) return null;
  if (tipo === 'reducao') {
    const fator = Number(candidato?.norma?.fator);
    if (!Number.isFinite(fator)) return null;
    return { tipo, ordem, fator };
  }
  return { tipo, ordem, fator: candidato?.norma?.fator ?? null };
}

function temAncoraDeItemDocumentado(candidato) {
  return (candidato?.ancoras || []).some((ancora) =>
    ANCORAS_ITEM_DOCUMENTADO.has(String(ancora?.tipo || '').toLowerCase()));
}

/**
 * Aplica o art. 7º-A somente entre institutos que ele disciplina. Tratamentos
 * com cálculo próprio permanecem na disputa operacional, pois não podem ser
 * convertidos artificialmente em percentual.
 */
function aplicarArt7A(candidatos, trace = []) {
  const todos = [...(candidatos || [])];
  const elegiveis = todos.filter((candidato) =>
    candidato?.norma?.camada === 'regime_especifico_da_operacao'
      || temAncoraDeItemDocumentado(candidato));
  const temRegimeDaOperacao = elegiveis.some((candidato) =>
    candidato?.norma?.camada === 'regime_especifico_da_operacao');
  const temItemDocumentado = elegiveis.some(temAncoraDeItemDocumentado);

  // O art. 7º-A resolve institutos concorrentes na MESMA operação. Essa
  // concorrência fica demonstrada quando o mesmo item fiscal recebeu um
  // tratamento do regime da operação e outro identificado no documento
  // (NCM/NBS/código de serviço etc.). Hipóteses alternativas inferidas apenas
  // do CNAE continuam no resolvedor normal; não são benefícios cumulativos.
  if (!temRegimeDaOperacao || !temItemDocumentado) {
    return { vivos: todos, afastados: [] };
  }

  const reconhecidos = elegiveis.map((candidato) => ({ candidato, regra: efeitoArt7A(candidato) }))
    .filter((entrada) => entrada.regra);
  if (reconhecidos.length < 2) return { vivos: todos, afastados: [] };

  const melhorOrdem = Math.min(...reconhecidos.map((entrada) => entrada.regra.ordem));
  let preferidos = reconhecidos.filter((entrada) => entrada.regra.ordem === melhorOrdem);
  if (preferidos[0]?.regra.tipo === 'reducao') {
    const menorFator = Math.min(...preferidos.map((entrada) => entrada.regra.fator));
    preferidos = preferidos.filter((entrada) => entrada.regra.fator === menorFator);
  }

  const idsPreferidos = new Set(preferidos.map((entrada) => entrada.candidato.norma.id));
  const reconhecidosIds = new Set(reconhecidos.map((entrada) => entrada.candidato.norma.id));
  const vivos = todos.filter((candidato) =>
    !reconhecidosIds.has(candidato.norma.id) || idsPreferidos.has(candidato.norma.id));
  const referencia = preferidos[0];
  const afastados = reconhecidos
    .filter((entrada) => !idsPreferidos.has(entrada.candidato.norma.id))
    .map((entrada) => ({
      norma: entrada.candidato.norma,
      motivo: referencia.regra.tipo === 'reducao' && entrada.regra.tipo === 'reducao'
        ? `art. 7º-A: prevalece a maior redução (${Math.round((1 - referencia.regra.fator) * 100)}%)`
        : `art. 7º-A: ${referencia.regra.tipo} precede ${entrada.regra.tipo}`,
    }));

  if (afastados.length) trace.push(Passo({
    etapa: 'precedencia', acao: 'aplicar_artigo_7a',
    alvo: preferidos.map((entrada) => entrada.candidato.norma.id).join(','),
    detalhe: `${afastados.length} tratamento(s) afastado(s), sem cumulação`,
    fonte: referencia.candidato.norma.origem,
  }));
  return { vivos, afastados };
}

/** Ordena candidatos: menor rank primeiro (camada mais forte). */
function ordenar(candidatos) {
  return [...(candidatos || [])]
    .map((c) => { c.rank = rankDaCamada(c.norma.camada); return c; })
    .sort((a, b) => a.rank - b.rank);
}

/**
 * Desempate dentro da MESMA camada, em ordem:
 *   1. âncora mais específica (NCM de 8 dígitos vence prefixo de 4)
 *   2. mais exigências satisfeitas — quem provou mais, decidiu melhor
 * Persistindo o empate com fatores diferentes, NÃO se escolhe: vira dúvida.
 */
function precisaoDaAncora(candidato) {
  const precisoes = (candidato.ancoras || [])
    .map((a) => (a.precisao != null ? Number(a.precisao) : String(a.valor || '').length));
  return precisoes.length ? Math.max(...precisoes) : 0;
}

function desempatar(mesmaCamada) {
  if (mesmaCamada.length <= 1) return { vencedor: mesmaCamada[0] || null, empateReal: false, empatados: [] };

  const ordenados = [...mesmaCamada].sort((a, b) => precisaoDaAncora(b) - precisaoDaAncora(a));
  const topo = precisaoDaAncora(ordenados[0]);
  const noTopo = ordenados.filter((c) => precisaoDaAncora(c) === topo);
  if (noTopo.length === 1) return { vencedor: noTopo[0], empateReal: false, empatados: [] };

  const fatores = new Set(noTopo.map((c) => String(c.norma.fator)));
  if (fatores.size === 1) return { vencedor: noTopo[0], empateReal: false, empatados: [] };

  // Fatores divergentes na mesma camada e mesma precisão: o motor não escolhe.
  // `vencedor: null` é intencional: devolver o primeiro aqui faria o chamador
  // simular silenciosamente um fator arbitrário, mesmo rotulando o estado como dúvida.
  return { vencedor: null, empateReal: true, empatados: noTopo };
}

/**
 * Resolve a precedência.
 *
 * @returns {{ vencedor, derrotados[], empateReal, empatados[], residual }}
 *  - `derrotados` guarda TODOS os que perderam, com o motivo — nada some.
 *  - `empateReal` sinaliza que o chamador deve rebaixar o estado para `duvida`.
 *  - `residual` indica que só sobrou a camada geral (o "art. 16" vem de dado,
 *    nunca de `else`: é a norma da última camada da ordem de avaliação).
 */
function resolver(candidatos, trace = []) {
  const art7a = aplicarArt7A(candidatos, trace);
  const vivos = ordenar(art7a.vivos);
  if (!vivos.length) {
    return { vencedor: null, derrotados: [], empateReal: false, empatados: [], residual: false };
  }

  const melhorRank = vivos[0].rank;
  const naCamada = vivos.filter((c) => c.rank === melhorRank);
  const { vencedor, empateReal, empatados } = desempatar(naCamada);

  const idsEmpatados = new Set(empatados.map((c) => c.norma.id));
  const referencia = vencedor || empatados[0];
  const derrotados = art7a.afastados.concat(vivos
    .filter((c) => c !== vencedor && !idsEmpatados.has(c.norma.id))
    .map((c) => ({
      norma: c.norma,
      motivo: c.rank > melhorRank
        ? `perdeu para camada mais forte (${referencia.norma.camada})`
        : 'perdeu no desempate dentro da mesma camada',
    })));

  trace.push(Passo({
    etapa: 'precedencia',
    acao: empateReal ? 'abrir_cenarios_paralelos' : 'eleger_vencedor',
    alvo: empateReal ? empatados.map((c) => c.norma.id).join(',') : vencedor.norma.id,
    detalhe: `camada ${referencia.norma.camada} (rank ${melhorRank})`
      + (derrotados.length ? ` · ${derrotados.length} derrotado(s)` : '')
      + (empateReal ? ` · ${empatados.length} cenários com fatores divergentes → nenhum eleito` : ''),
    fonte: referencia.norma.origem,
  }));

  return {
    vencedor,
    derrotados,
    empateReal,
    empatados,
    residual: !!vencedor && vencedor.norma.camada === camadaResidual(),
  };
}

module.exports = {
  resolver, ordenar, desempatar, precisaoDaAncora, efeitoArt7A, aplicarArt7A,
};
