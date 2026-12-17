/**
 * Contratos internos do motor — as formas que trafegam entre as camadas.
 *
 * Este arquivo é a **pedra angular**: `fonte/`, `fatos/` e `nucleo/` conversam
 * exclusivamente por estas formas. Quem quiser saber "o que conversa com o quê",
 * lê daqui.
 *
 *   fonte/    →  Norma { exigencias: Exigencia[] }
 *   fatos/    →  FactSet { fatos: Fato[] }
 *   nucleo/   →  Candidato → Veredicto → Parcela (contrato.js)
 *
 * Nenhuma forma aqui carrega número de artigo em lógica: `artigo` é sempre um campo
 * de dado, copiado do JSON de origem.
 */
'use strict';

// ── vocabulário fechado ─────────────────────────────────────────────────────

/**
 * Operadores de proposição. **Fechados de propósito.** Pedido de operador novo é
 * revisão arquitetural, não um `case` a mais — é o que impede a DSL de virar
 * linguagem de programação em JSON.
 */
const OPERADORES = Object.freeze([
  'existe',        // o fato existe e tem valor
  'inexiste',      // o fato foi verificado e não ocorre
  'igual',         // valor === alvo
  'em_lista',      // valor ∈ alvo[]
  'prefixo_em',    // valor começa com algum de alvo[] (NCM, NBS, CNAE)
  'entre',         // alvo = [min, max]
  'contem_texto',  // descrição contém termo
  'manual',        // só o contador responde — a válvula de escape honesta
]);

/** Força probatória de um fato. Índício nunca satisfaz exigência que pede prova. */
const FORCAS = Object.freeze(['prova', 'indicio', 'declaracao']);

/** Veredicto de uma exigência contra o conjunto de fatos. */
const VEREDICTOS = Object.freeze(['provado', 'refutado', 'ausente', 'ambiguo']);

/** Natureza da exigência — muda o efeito quando refutada. */
const NATUREZAS = Object.freeze(['incidencia', 'gate', 'condicao', 'exclusao']);

/** Papel de uma âncora. Nenhuma âncora confirma sozinha (ver constituicao.js). */
const PAPEIS_ANCORA = Object.freeze(['propoe', 'confirma']);

/** Efeito jurídico preservado separadamente do método numérico de simulação. */
const TIPOS_EFEITO = Object.freeze([
  'reducao', 'aliquota_zero', 'isencao', 'regime_proprio', 'regra_geral',
]);

/** Nem todo regime pode ser reduzido a um multiplicador. */
const METODOS_CALCULO = Object.freeze(['fator', 'aliquota_propria', 'sem_calculo']);

/** Família documental que uma norma/âncora pode alcançar na triagem. */
const FAMILIAS_OPERACIONAIS = Object.freeze(['mercadoria', 'servico', 'misto']);

const VIGENCIA_PADRAO = Object.freeze({ de: '2026-01-01', ate: '2033-12-31' });

// ── fábricas ────────────────────────────────────────────────────────────────

function assertEm(valor, lista, campo) {
  if (!lista.includes(valor)) {
    throw new Error(`MOTOR_LC214_${campo}_INVALIDO: "${valor}" — esperado um de [${lista.join(', ')}]`);
  }
  return valor;
}

/**
 * Exigência: o que uma norma exige para ser aplicada.
 *
 * `na_ausencia` é o coração do desenho — declara o que fazer quando não se sabe.
 * O padrão é `condicionado`: na dúvida, o motor não concede.
 */
function Exigencia({
  id, rotulo, fonte, natureza = 'condicao', cumulativa = true,
  proposicao, forca_minima = 'prova', na_ausencia = 'condicionado',
  prova_que_resolve = null, efeito_se_refutada = 'derruba_norma',
}) {
  if (!id) throw new Error('MOTOR_LC214_EXIGENCIA_SEM_ID');
  assertEm(natureza, NATUREZAS, 'NATUREZA');
  assertEm(forca_minima, FORCAS, 'FORCA');
  if (proposicao) assertEm(proposicao.operador, OPERADORES, 'OPERADOR');
  return Object.freeze({
    id: String(id),
    rotulo: rotulo || String(id),
    fonte: Object.freeze({
      artigo: fonte?.artigo != null ? String(fonte.artigo) : null,
      dispositivo: fonte?.dispositivo || null,
      anexo: fonte?.anexo || null,
      item: fonte?.item ?? null,
      arquivo: fonte?.arquivo || null,
    }),
    natureza,
    cumulativa: !!cumulativa,
    proposicao: proposicao ? Object.freeze({ ...proposicao }) : null,
    forca_minima,
    na_ausencia,
    prova_que_resolve: prova_que_resolve ? Object.freeze({ ...prova_que_resolve }) : null,
    efeito_se_refutada,
  });
}

/**
 * Norma: um tratamento tributário compilado de um artigo da base auditada.
 * `camada` decide precedência (ver constituicao.rankDaCamada) — nunca o número do artigo.
 */
function Norma({
  id, artigo, dispositivo = null, anexo = null, item = null,
  camada, fator = null, rotulo = null, tipo = null,
  exigencias = [], ancoras = [], exclusoes = [],
  creditoAdquirente = null, segregacao = null,
  artigoEnquadramento = null, artigoEfeito = null,
  tipoEfeito = null, metodoCalculo = null, aliquotaPropria = null,
  baseCalculo = null, efeitosCredito = null, exclusoesBaseCalculo = [],
  escopoOperacional = null,
  orientacoes = [], vigencia = VIGENCIA_PADRAO, origem = null, teses = [],
}) {
  if (!id) throw new Error('MOTOR_LC214_NORMA_SEM_ID');
  if (!camada) throw new Error(`MOTOR_LC214_NORMA_SEM_CAMADA: ${id}`);
  const artigoPublicado = artigoEfeito ?? artigo;
  const efeito = tipoEfeito || (fator == null ? 'regime_proprio'
    : Number(fator) === 1 ? 'regra_geral'
      : Number(fator) === 0 ? 'aliquota_zero' : 'reducao');
  const metodo = metodoCalculo || (fator == null ? 'sem_calculo' : 'fator');
  assertEm(efeito, TIPOS_EFEITO, 'TIPO_EFEITO');
  assertEm(metodo, METODOS_CALCULO, 'METODO_CALCULO');
  const familiasOperacionais = escopoOperacional?.familias == null
    ? [...FAMILIAS_OPERACIONAIS]
    : [...new Set(escopoOperacional.familias.map((f) => assertEm(
      String(f), FAMILIAS_OPERACIONAIS, 'FAMILIA_OPERACIONAL'
    )))];
  if (!familiasOperacionais.length) {
    throw new Error(`MOTOR_LC214_NORMA_SEM_FAMILIA_OPERACIONAL: ${id}`);
  }
  return Object.freeze({
    id: String(id),
    /** Compatibilidade: `artigo` é o dispositivo que produz o efeito. */
    artigo: artigoPublicado != null ? String(artigoPublicado) : null,
    artigoEnquadramento: artigoEnquadramento != null
      ? String(artigoEnquadramento) : artigo != null ? String(artigo) : null,
    artigoEfeito: artigoPublicado != null ? String(artigoPublicado) : null,
    dispositivo, anexo, item,
    camada, tipo,
    fator: fator == null ? null : Number(fator),
    efeito: Object.freeze({
      tipo: efeito,
      metodoCalculo: metodo,
      fator: fator == null ? null : Number(fator),
      aliquotaPropria: aliquotaPropria ?? null,
      baseCalculo: baseCalculo ?? null,
      efeitosCredito: efeitosCredito ?? null,
      exclusoesBaseCalculo: Object.freeze(exclusoesBaseCalculo || []),
    }),
    rotulo,
    exigencias: Object.freeze(exigencias),
    ancoras: Object.freeze(ancoras),
    exclusoes: Object.freeze(exclusoes),
    creditoAdquirente,
    segregacao: segregacao ? Object.freeze({ ...segregacao }) : null,
    escopoOperacional: Object.freeze({ familias: Object.freeze(familiasOperacionais) }),
    escopoOperacionalDeclarado: escopoOperacional?.familias != null,
    vigencia: Object.freeze({ ...VIGENCIA_PADRAO, ...(vigencia || {}) }),
    /** de onde veio — para o debug apontar o arquivo e o caminho JSON */
    origem: Object.freeze({ arquivo: origem?.arquivo || null, caminho: origem?.caminho || null }),
    teses: Object.freeze(teses),
    orientacoes: Object.freeze(orientacoes || []),
  });
}

/**
 * Âncora: o que trouxe uma norma à mesa (NCM, NBS, CNAE, código de serviço).
 * `papel` é sempre `propoe` para códigos — a constituição proíbe confirmar por código.
 */
function Ancora({
  tipo, valor, papel = 'propoe', origem = null, precisao = null, inciso = null,
  familiasOperacionais = null,
}) {
  assertEm(papel, PAPEIS_ANCORA, 'PAPEL_ANCORA');
  const familias = familiasOperacionais == null ? null
    : [...new Set(familiasOperacionais.map((f) => assertEm(
      String(f), FAMILIAS_OPERACIONAIS, 'FAMILIA_OPERACIONAL_ANCORA'
    )))];
  if (familias && !familias.length) throw new Error('MOTOR_LC214_ANCORA_SEM_FAMILIA_OPERACIONAL');
  return Object.freeze({
    tipo, valor: valor == null ? null : String(valor), papel, origem, precisao,
    /** por qual inciso/bloco do mapa operacional este valor entrou */
    inciso: inciso == null ? null : String(inciso),
    familiasOperacionais: familias ? Object.freeze(familias) : null,
  });
}

/**
 * Exclusão escopada. O escopo é o que impede um artigo de anular outro —
 * a causa exata da regressão do NCM 07108000 (art. 148/Anexo XV matava 135 e 138).
 */
function Exclusao({ tipo, valores, escopo, motivo = null }) {
  if (!escopo?.artigo) throw new Error('MOTOR_LC214_EXCLUSAO_SEM_ESCOPO');
  return Object.freeze({
    tipo,
    valores: Object.freeze(valores || []),
    escopo: Object.freeze({
      artigo: String(escopo.artigo),
      anexo: escopo.anexo || null,
      item: escopo.item ?? null,
      // Um CNAE pode ENTRAR por um inciso e ser EXCLUÍDO em outro — são hipóteses
      // diferentes do mesmo artigo. Sem esta granularidade, a exclusão de um
      // inciso mata a entrada legítima de outro.
      inciso: escopo.inciso == null ? null : String(escopo.inciso),
    }),
    motivo,
  });
}

/** Fato: o que o sistema sabe sobre a operação, com origem e força. */
function Fato({ tipo, valor, origem, forca = 'indicio', confianca = null, ref = null }) {
  assertEm(forca, FORCAS, 'FORCA');
  return Object.freeze({ tipo, valor, origem, forca, confianca, ref });
}

/**
 * Conjunto de fatos de uma unidade de decisão. `ausentes` é explícito:
 * fato ausente **nunca** é tratado como falso.
 */
function FactSet({ fatos = [], ausentes = [], escopo = null, competencia = null, alertas = [] }) {
  const porTipo = new Map();
  for (const f of fatos) {
    if (!porTipo.has(f.tipo)) porTipo.set(f.tipo, []);
    porTipo.get(f.tipo).push(f);
  }
  return Object.freeze({
    fatos: Object.freeze(fatos),
    porTipo,
    ausentes: new Set(ausentes),
    /** problemas do documento que o contador precisa ver (ex.: NCM inexistente) */
    alertas: Object.freeze(alertas),
    escopo, competencia,
    obter(tipo) { return porTipo.get(tipo) || []; },
    conhece(tipo) { return porTipo.has(tipo); },
  });
}

/** Candidato: norma ancorada à operação, ainda não confirmada. */
function Candidato({ norma, ancoras = [], rank = null }) {
  return { norma, ancoras, rank, veredictos: [], estado: null, descartadoPor: null };
}

/** Passo do rastro. É o que faz o debug apontar arquivo, caminho e porquê. */
function Passo({ etapa, acao, alvo = null, detalhe = null, fonte = null }) {
  return Object.freeze({ etapa, acao, alvo, detalhe, fonte, t: Date.now() });
}

module.exports = {
  OPERADORES, FORCAS, VEREDICTOS, NATUREZAS, PAPEIS_ANCORA,
  TIPOS_EFEITO, METODOS_CALCULO, FAMILIAS_OPERACIONAIS, VIGENCIA_PADRAO,
  Exigencia, Norma, Ancora, Exclusao, Fato, FactSet, Candidato, Passo,
};
