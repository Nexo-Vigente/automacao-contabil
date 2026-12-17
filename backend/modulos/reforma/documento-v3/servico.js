/**
 * Serviço do documento 3.001 — a porta que o controller usa.
 *
 * Junta as três camadas e nada mais:
 *   contexto (banco + motor) + tema (marca do escritório) → montar → Tela | PDF
 *
 * **O modo é decidido aqui, no servidor.** `modo: 'tela'` devolve fragmento;
 * `modo: 'pdf'` devolve documento completo. O frontend não converte um no outro
 * — foi exatamente essa conversão no cliente que imprimiu o logo em tamanho
 * natural na tentativa anterior.
 *
 * Tenant e pool chegam prontos do controller. Este módulo não resolve nem um
 * nem outro.
 */
'use strict';

const contexto = require('./contexto');
const lucroPresumidoV3 = require('../lucro-presumido-v3');
const tema = require('./tema-v3');
const montar = require('./montar');
const apresentacaoV3 = require('./apresentacao-v3');
const docPdf = require('../../cps/escritorio-documento-pdf.service');
const { familiaRegime, montarSituacaoAtual } = require('./situacao-atual-v3');
const { montarComposicaoDas } = require('./composicao-das-v3');
const { montarTabelasSimples } = require('./tabela-simples-v3');
const { montarTransicao } = require('./transicao-v3');
const { montarSimulacaoV3 } = require('./simulacao-v3');
const motorV3 = require('../motor-v3');

const ORDEM_ANEXOS = Object.freeze(['I', 'II', 'III', 'IV', 'V']);

function unirAnexos(matriz, filial) {
  return Object.freeze([...new Set([...(matriz || []), ...(filial || [])])]
    .sort((a, b) => ORDEM_ANEXOS.indexOf(a) - ORDEM_ANEXOS.indexOf(b)));
}

function concatenarEmissaoMes(matriz, filial) {
  const linhas = [...(matriz?.linhas || []), ...(filial?.linhas || [])];
  const totalLinhasCentavos = linhas.reduce(
    (soma, linha) => soma + (Number(linha.valorCentavos) || 0), 0);
  return Object.freeze({
    ...(matriz || {}),
    linhas: Object.freeze(linhas),
    totalLinhasCentavos,
    totalDocumentalCentavos: totalLinhasCentavos,
    documentosSemValor: (matriz?.documentosSemValor || 0) + (filial?.documentosSemValor || 0),
  });
}

/** Overlay de exibição + DAS da pessoa jurídica no mesmo PA. */
function anexarFilialNoContexto(ctx, ctxFilial) {
  const rbt12Matriz = ctx.rbt12;
  const rbt12Filial = ctxFilial.rbt12;
  const situacaoMatriz = ctx.situacaoAtual;
  const situacaoFilial = ctxFilial.situacaoAtual;
  ctx.filial = ctxFilial.empresa;
  ctx.rbt12 = contexto.anexarEstabelecimentosRbt12(rbt12Matriz, rbt12Filial);
  ctx.emissaoAtividadeFilial = ctxFilial.emissaoAtividade;
  ctx.emissaoAtividadePessoaJuridica = contexto.anexarEstabelecimentosEmissao(
    ctx.emissaoAtividade, ctxFilial.emissaoAtividade);
  ctx.situacaoAtual = Object.freeze({
    ...situacaoMatriz,
    faturamentoMesMatrizCentavos: situacaoMatriz.faturamentoMesCentavos,
    faturamentoMesFilialCentavos: situacaoFilial.faturamentoMesCentavos,
  });
  ctx.situacaoFilial = situacaoFilial;
  ctx.situacaoPessoaJuridica = montarSituacaoAtual({
    rbt12: contexto.somarRbt12(rbt12Matriz, rbt12Filial),
    mesAtual: contexto.somarMesAtual(
      contexto.mesAtualDeSituacao(situacaoMatriz),
      contexto.mesAtualDeSituacao(situacaoFilial),
    ),
    empresa: Object.freeze({
      ...ctx.empresa,
      anexos: unirAnexos(ctx.empresa.anexos, ctxFilial.empresa.anexos),
    }),
    segregacaoIcms: contexto.somarSegregacaoIcms(
      situacaoMatriz.segregacaoIcms, situacaoFilial.segregacaoIcms),
  });
  ctx.composicaoDasFilial = montarComposicaoDas(situacaoFilial);
  ctx.composicaoDasPessoaJuridica = montarComposicaoDas(ctx.situacaoPessoaJuridica);
  ctx.tabelasSimplesFilial = montarTabelasSimples(situacaoFilial);
  ctx.tabelasSimplesPessoaJuridica = montarTabelasSimples(ctx.situacaoPessoaJuridica);
  ctx.transicaoFilial = montarTransicao(ctx.composicaoDasFilial);
  ctx.transicaoPessoaJuridica = montarTransicao(ctx.composicaoDasPessoaJuridica);
  ctx.enquadramentoLegalFilial = ctxFilial.enquadramentoLegal;
  ctx.enquadramentoLegalPessoaJuridica = contexto.unirEnquadramento(
    ctx.enquadramentoLegal, ctxFilial.enquadramentoLegal);
  ctx.simulacaoFilial = montarSimulacaoV3({
    situacaoAtual: situacaoFilial,
    composicaoDas: ctx.composicaoDasFilial,
    emissao: ctxFilial.emissaoMesAtividade,
    enquadramentoLegal: ctxFilial.enquadramentoLegal,
  });
  ctx.simulacaoPessoaJuridica = montarSimulacaoV3({
    situacaoAtual: ctx.situacaoPessoaJuridica,
    composicaoDas: ctx.composicaoDasPessoaJuridica,
    emissao: concatenarEmissaoMes(ctx.emissaoMesAtividade, ctxFilial.emissaoMesAtividade),
    enquadramentoLegal: ctx.enquadramentoLegalPessoaJuridica,
  });
  ctx.fiscalFilial = ctxFilial.fiscal;
  ctx.fiscalPessoaJuridica = Object.freeze({
    entradas: contexto.somarFluxo(ctx.fiscal.entradas, ctxFilial.fiscal.entradas),
    saidas: contexto.somarFluxo(ctx.fiscal.saidas, ctxFilial.fiscal.saidas),
  });
  ctx.topTomadoresFilial = ctxFilial.topTomadores;
  ctx.topTomadoresPessoaJuridica = contexto.fundirTomadores(
    ctx.topTomadores, ctxFilial.topTomadores);
  ctx.topFornecedoresFilial = ctxFilial.topFornecedores;
  ctx.topFornecedoresPessoaJuridica = contexto.fundirFornecedores(
    ctx.topFornecedores, ctxFilial.topFornecedores);
  ctx.creditoComprasFilial = ctxFilial.creditoCompras;
  ctx.creditoComprasPessoaJuridica = motorV3.iniciar().classificarCreditoCompras({
    topFornecedores: ctx.topFornecedoresPessoaJuridica,
  });
  return ctx;
}

function raizCnpj(cnpj) {
  return String(cnpj || '').replace(/\D/g, '').slice(0, 8);
}

function exigirFilialId(valor, empresaId) {
  const filialId = Number(valor);
  if (!Number.isInteger(filialId) || filialId <= 0) return null;
  if (filialId === Number(empresaId)) {
    throw Object.assign(new Error('DOCUMENTO_V3_FILIAL_IGUAL_MATRIZ'), { status: 400 });
  }
  return filialId;
}

async function construirCtxComFilial(opcoes = {}) {
  const { empresaFilialId, ...resto } = opcoes;
  const ctx = await construirCtx(resto);
  const filialId = exigirFilialId(empresaFilialId, resto.empresaId);
  if (!filialId) return ctx;
  const ctxFilial = await construirCtx({
    ...resto,
    empresaId: filialId,
    competenciaSolicitada: ctx.competencia.fim,
  });
  const raizMatriz = raizCnpj(ctx.empresa.cnpj);
  const raizFilial = raizCnpj(ctxFilial.empresa.cnpj);
  if (raizMatriz && raizFilial && raizMatriz !== raizFilial) {
    throw Object.assign(new Error('DOCUMENTO_V3_FILIAL_RAIZ_DIVERGENTE'), { status: 400 });
  }
  return anexarFilialNoContexto(ctx, ctxFilial);
}

const MODOS = Object.freeze(['tela', 'pdf']);
const FORMATOS = Object.freeze(['normal', 'detalhado']);
const BLOCOS_NORMAL = Object.freeze(['H1', 'N1', 'R1']);

function exigirModo(modo) {
  const m = String(modo || '').trim().toLowerCase();
  if (!MODOS.includes(m)) {
    throw new Error(`DOCUMENTO_V3_MODO_INVALIDO: ${modo}. Use ${MODOS.join(' ou ')}.`);
  }
  return m;
}

function exigirFormato(formato = 'detalhado') {
  const f = String(formato || '').trim().toLowerCase();
  if (!FORMATOS.includes(f)) throw new Error(`DOCUMENTO_V3_FORMATO_INVALIDO: ${formato}`);
  return f;
}

function blocosDoFormato(apresentacao, formato, blocos = null) {
  if (Array.isArray(blocos) && blocos.length) return blocos;
  return exigirFormato(formato) === 'normal'
    ? [...BLOCOS_NORMAL]
    : apresentacao.ordem.filter((id) => id !== 'N1');
}

function idsComComplementoLp(ids, includeLucroPresumido) {
  if (!includeLucroPresumido || (ids || []).includes('C5LP')) return ids || [];
  const lista = [...ids];
  const idxR1 = lista.indexOf('R1');
  if (idxR1 >= 0) lista.splice(idxR1, 0, 'C5LP');
  else lista.push('C5LP');
  return lista;
}

/** Capítulo com META.regimes só entra na família cadastral correspondente. */
function filtrarBlocosPorRegime(ids, empresa, opcoes = {}) {
  const familia = familiaRegime(empresa);
  return (ids || []).filter((id) => {
    const bloco = montar.REGISTRO[id] || montar.VARIANTES[id]?.padrao;
    const regimes = bloco?.META?.regimes;
    if (!Array.isArray(regimes) || !regimes.length) return true;
    if (id === 'C5LP' && familia === 'simples') return !!opcoes.includeLucroPresumido;
    return regimes.includes(familia);
  });
}

/** Contexto documental + tema, no formato que os blocos consomem. */
async function construirCtx(opcoes) {
  const [dados, temaResolvido] = await Promise.all([
    contexto.construir(opcoes),
    tema.resolverTema(opcoes.tenantSlug),
  ]);
  return { ...dados, tema: temaResolvido };
}

function prepararMontagem(ctx, opcoes = {}, blocos = null) {
  const apresentacao = apresentacaoV3.resolver({
    tenantSlug: opcoes.tenantSlug, idsDisponiveis: Object.keys(montar.REGISTRO),
  });
  const formato = exigirFormato(opcoes.formato);
  const incluirLp = !!opcoes.includeLucroPresumido;
  const blocosAtivos = filtrarBlocosPorRegime(
    idsComComplementoLp(blocosDoFormato(apresentacao, formato, blocos), incluirLp),
    ctx.empresa, { includeLucroPresumido: incluirLp });
  return { ctx, blocos: blocosAtivos, variantes: apresentacao.variantes, apresentacao };
}

function renderizar(ctx, opcoes, modo, blocos = null) {
  ctx.modoDocumento = modo;
  const montagem = prepararMontagem(ctx, opcoes, blocos);
  if (modo === 'tela') return montar.montarFragmento(montagem);
  return montar.montarDocumento({
    ...montagem,
    cssPdf: tema.cssPdf(ctx.tema, montar.cssDosBlocos(montagem), apresentacaoV3.css(montagem.apresentacao)),
    marcaDaguaHtml: tema.marcaDaguaHtml(),
    titulo: ctx.empresa.razao ? `Reforma Tributária — ${ctx.empresa.razao}` : 'Reforma Tributária',
  });
}

function resposta(ctx, modo, html) {
  return {
    html,
    modo,
    meses: ctx.competencia.meses,
    competencia: { fim: ctx.competencia.fim, label: ctx.competencia.label },
    versao: ctx.versao,
  };
}

/** Uma fabricação do contexto produz as duas projeções que Tela e PDF consomem. */
async function gerarPacoteHtml({ blocos, ...opcoes } = {}) {
  const ctx = await construirCtxComFilial(opcoes);
  const pacote = {};
  for (const formato of FORMATOS) {
    const opcoesFormato = { ...opcoes, formato };
    pacote[formato] = {
      tela: resposta(ctx, 'tela', renderizar(ctx, opcoesFormato, 'tela', blocos)),
      pdf: resposta(ctx, 'pdf', renderizar(ctx, opcoesFormato, 'pdf', blocos)),
    };
  }
  return pacote;
}

/**
 * HTML da 3.001 no modo pedido.
 * @returns {{ html: string, modo: string, meses: object[], competencia: object, versao: string }}
 */
async function gerarHtml({ modo, blocos, ...opcoes } = {}) {
  const m = exigirModo(modo);
  exigirFormato(opcoes.formato);
  const ctx = await construirCtxComFilial(opcoes);
  return resposta(ctx, m, renderizar(ctx, opcoes, m, blocos));
}

/** PDF da 3.001, impresso a partir do documento completo. */
async function gerarPdf({ blocos, ...opcoes } = {}) {
  const ctx = await construirCtxComFilial(opcoes);
  ctx.modoDocumento = 'pdf';
  const apresentacao = apresentacaoV3.resolver({
    tenantSlug: opcoes.tenantSlug, idsDisponiveis: Object.keys(montar.REGISTRO),
  });
  const formato = exigirFormato(opcoes.formato);
  const incluirLp = !!opcoes.includeLucroPresumido;
  const blocosAtivos = filtrarBlocosPorRegime(
    idsComComplementoLp(blocosDoFormato(apresentacao, formato, blocos), incluirLp),
    ctx.empresa, { includeLucroPresumido: incluirLp });
  const montagem = { ctx, blocos: blocosAtivos, variantes: apresentacao.variantes, apresentacao };
  const { pdf } = await montar.montarPdf({
    ...montagem,
    cssPdf: tema.cssPdf(ctx.tema, montar.cssDosBlocos(montagem), apresentacaoV3.css(apresentacao)),
    marcaDaguaHtml: tema.marcaDaguaHtml(),
    titulo: ctx.empresa.razao ? `Reforma Tributária — ${ctx.empresa.razao}` : 'Reforma Tributária',
  });
  return { pdf, competencia: ctx.competencia.fim, empresaId: ctx.empresa.id };
}

async function gerarPdfDeHtml(html) {
  const documento = String(html || '');
  if (!/<!doctype html>/i.test(documento) || !/class="rt3-doc rt3-doc--pdf"/i.test(documento)) {
    throw new Error('DOCUMENTO_V3_HTML_PDF_INVALIDO');
  }
  return docPdf.htmlToPdf(documento);
}

/** Calcula a camada LP a partir do mesmo contexto completo usado pelo V3. */
async function simularLucroPresumido({ tributosManuais = null, ...opcoes } = {}) {
  const ctx = await contexto.construir(opcoes);
  const classificacao = ctx.lucroPresumido.classificacao
    || lucroPresumidoV3.classificarReceitas(ctx.lucroPresumido);
  const calculo = lucroPresumidoV3.calcularReformaProjetada({
    pacote: ctx.lucroPresumido,
    classificacao,
    tributosManuais,
  });
  return Object.freeze({
    schema: 'reforma_lucro_presumido_simulacao_v1',
    empresaId: ctx.empresa.id,
    competencia: ctx.competencia.fim,
    classificacao,
    calculo,
  });
}

module.exports = { gerarHtml, gerarPdf, gerarPacoteHtml, gerarPdfDeHtml, MODOS, FORMATOS,
  BLOCOS_NORMAL, exigirFormato, blocosDoFormato, filtrarBlocosPorRegime, simularLucroPresumido };
