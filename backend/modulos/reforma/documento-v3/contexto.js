/**
 * Contexto do documento 3.001 — junta o retrato do banco com o veredito do motor.
 *
 *   dados-v3 (empresa e janela)             ─┐
 *   camada-fiscal-v3 (documentos e itens)   ├─→ ctx ─→ blocos
 *   motor-v3 (regra da LC 214)              ┘
 *
 * É a única camada que fala com os dois. Bloco nenhum consulta banco nem chama
 * motor: bloco recebe `ctx` pronto e desenha. Foi assim que a 2.001 acabou com
 * a regra tributária espalhada por dezoito arquivos.
 *
 * O que este arquivo NÃO faz, de propósito:
 *  - não inventa valor: nota sem receita é contada à parte, nunca vira zero calado;
 *  - não promove estado: o que o motor devolveu como `condicionado` chega assim
 *    ao bloco, e é o bloco que decide como dizer isso ao cliente;
 *  - não escolhe alíquota: fator `null` continua `null` e o imposto fica
 *    indeterminado, em vez de sair um número bonito e falso.
 *
 * Centavos: os valores das notas somam em centavos inteiros e só voltam a reais
 * na saída. Somar float doze meses seguidos desloca o total.
 */
'use strict';

const motorV3 = require('../motor-v3');
const camadaFiscalV3 = require('../camada-fiscal-v3');
const identificacaoOperacionalV3 = require('../identificacao-operacional-v3');
const dadosV3 = require('./dados-v3');
const { montarSituacaoAtual } = require('./situacao-atual-v3');
const { montarComposicaoDas } = require('./composicao-das-v3');
const { montarTabelasSimples } = require('./tabela-simples-v3');
const { montarBaseSimulacao } = require('./base-simulacao-v3');
const { montarEnquadramentoLegal } = require('./enquadramento-legal-v3');
const { montarSimulacaoV3 } = require('./simulacao-v3');
const { montarTransicao } = require('./transicao-v3');
const lucroPresumidoV3 = require('../lucro-presumido-v3');

/** Reais → centavos inteiros. */
function centavos(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Centavos inteiros → reais. */
function reais(cent) {
  return Math.round(Number(cent) || 0) / 100;
}

/** Acrescenta o pacote LP somente depois que o contexto base do V3 está completo. */
function concluirContexto(contexto) {
  const contextoBase = Object.freeze(contexto);
  const pacote = lucroPresumidoV3.organizarDadosV3(contextoBase);
  const classificacao = lucroPresumidoV3.classificarReceitas(pacote);
  const calculo = classificacao.linhas.length
    ? lucroPresumidoV3.calcularReformaProjetada({ pacote, classificacao })
    : null;
  const lucroPresumido = Object.freeze({ ...pacote, classificacao, calculo });
  return Object.freeze({ ...contextoBase, lucroPresumido });
}

function digitos(v) {
  return String(v == null ? '' : v).replace(/\D/g, '');
}

/** CNAE principal da empresa, do registro cru — sem tabela intermediária. */
function cnaePrincipal(raw) {
  return digitos(raw?.cnae_fiscal || raw?.cnae_principal).slice(0, 7) || null;
}

/** Quanto de cada estado o motor devolveu — o retrato honesto da apuração. */
function resumirParcelas(parcelas) {
  const porEstado = Object.create(null);
  let baseCent = 0;
  let semFatorCent = 0;
  for (const p of parcelas || []) {
    const cent = centavos(p.valor);
    baseCent += cent;
    const e = p.estado || 'desconhecido';
    porEstado[e] = reais(centavos(porEstado[e] || 0) + cent);
    if (p.tratamento?.fator == null) semFatorCent += cent;
  }
  return {
    base: reais(baseCent),
    porEstado,
    /** receita cujo imposto o motor não pôde determinar — nunca vira zero */
    semFatorDefinido: reais(semFatorCent),
    parcelas: parcelas || [],
  };
}

function resumirFluxo(documentos, sentido) {
  const selecionados = (documentos || []).filter((doc) => doc.sentido === sentido);
  const porCompetencia = new Map();
  const porFamilia = {
    mercadoria: { valorCentavos: 0, notas: 0, semValor: 0 },
    servico: { valorCentavos: 0, notas: 0, semValor: 0 },
    misto: { valorCentavos: 0, notas: 0, semValor: 0 },
    indeterminado: { valorCentavos: 0, notas: 0, semValor: 0 },
  };
  let totalCentavos = 0;
  let documentosComValor = 0;
  for (const doc of selecionados) {
    const familia = porFamilia[doc.familia] || porFamilia.indeterminado;
    familia.notas += 1;
    const comp = porCompetencia.get(doc.competencia) || {
      competencia: doc.competencia, valorCentavos: 0, notas: 0, semValor: 0,
    };
    comp.notas += 1;
    if (Number.isInteger(doc.valorTotalCentavos)) {
      totalCentavos += doc.valorTotalCentavos;
      documentosComValor += 1;
      familia.valorCentavos += doc.valorTotalCentavos;
      comp.valorCentavos += doc.valorTotalCentavos;
    } else {
      familia.semValor += 1;
      comp.semValor += 1;
    }
    porCompetencia.set(doc.competencia, comp);
  }
  return Object.freeze({
    sentido,
    notas: selecionados.length,
    totalCentavos,
    documentosComValor,
    documentosSemValor: selecionados.length - documentosComValor,
    porFamilia: Object.freeze(Object.fromEntries(Object.entries(porFamilia)
      .map(([familia, resumo]) => [familia, Object.freeze(resumo)]))),
    porCompetencia: Object.freeze([...porCompetencia.values()].sort((a, b) =>
      a.competencia.localeCompare(b.competencia)).map(Object.freeze)),
  });
}

function somarFluxo(matriz, filial) {
  if (!matriz || !filial) throw new Error('DOCUMENTO_V3_FLUXO_SOMA_AUSENTE');
  const familias = ['mercadoria', 'servico', 'misto', 'indeterminado'];
  const porFamilia = Object.fromEntries(familias.map((familia) => {
    const a = matriz.porFamilia?.[familia] || { valorCentavos: 0, notas: 0, semValor: 0 };
    const b = filial.porFamilia?.[familia] || { valorCentavos: 0, notas: 0, semValor: 0 };
    return [familia, Object.freeze({
      valorCentavos: a.valorCentavos + b.valorCentavos,
      notas: a.notas + b.notas,
      semValor: a.semValor + b.semValor,
    })];
  }));
  const porComp = new Map();
  for (const item of [...(matriz.porCompetencia || []), ...(filial.porCompetencia || [])]) {
    const atual = porComp.get(item.competencia) || {
      competencia: item.competencia, valorCentavos: 0, notas: 0, semValor: 0,
    };
    atual.valorCentavos += item.valorCentavos;
    atual.notas += item.notas;
    atual.semValor += item.semValor;
    porComp.set(item.competencia, atual);
  }
  return Object.freeze({
    sentido: matriz.sentido,
    notas: matriz.notas + filial.notas,
    totalCentavos: matriz.totalCentavos + filial.totalCentavos,
    documentosComValor: matriz.documentosComValor + filial.documentosComValor,
    documentosSemValor: matriz.documentosSemValor + filial.documentosSemValor,
    porFamilia: Object.freeze(porFamilia),
    porCompetencia: Object.freeze([...porComp.values()]
      .sort((a, b) => a.competencia.localeCompare(b.competencia)).map(Object.freeze)),
  });
}

function chaveParceiro(item) {
  return `${item.painel}|${item.documento || item.nome}`;
}

function fundirParceiro(a, b) {
  const preferir = (campo) => (a[campo] && a[campo] !== 'incerto' ? a[campo] : (b[campo] || a[campo]));
  return Object.freeze({
    ...a,
    ...b,
    nome: a.nome || b.nome,
    valorCentavos: (a.valorCentavos || 0) + (b.valorCentavos || 0),
    valorBaseCreditoCentavos: (Number(a.valorBaseCreditoCentavos) || 0)
      + (Number(b.valorBaseCreditoCentavos) || 0),
    notas: (a.notas || 0) + (b.notas || 0),
    competencias: (a.competencias || 0) + (b.competencias || 0),
    perfilCliente: a.perfilCliente || b.perfilCliente,
    creditoRamo: a.creditoRamo != null ? a.creditoRamo : b.creditoRamo,
    regimeId: preferir('regimeId'),
    regimeLabel: preferir('regimeLabel'),
    regimeTom: preferir('regimeTom'),
  });
}

function fundirListaParceiros(matriz = [], filial = []) {
  const mapa = new Map();
  for (const item of [...matriz, ...filial]) {
    const chave = chaveParceiro(item);
    mapa.set(chave, mapa.has(chave) ? fundirParceiro(mapa.get(chave), item) : item);
  }
  return [...mapa.values()].sort((a, b) => b.notas - a.notas
    || b.valorCentavos - a.valorCentavos
    || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
}

function fundirTomadores(matriz, filial, limite = 10) {
  if (!matriz || !filial) throw new Error('DOCUMENTO_V3_TOMADORES_SOMA_AUSENTE');
  const n = Number.isInteger(Number(limite)) && Number(limite) > 0 ? Number(limite) : 10;
  return Object.freeze({
    venda: Object.freeze(fundirListaParceiros(matriz.venda, filial.venda).slice(0, n)),
    servico: Object.freeze(fundirListaParceiros(matriz.servico, filial.servico).slice(0, n)),
    documentosSemValor: (matriz.documentosSemValor || 0) + (filial.documentosSemValor || 0),
    totalDocumentalCentavos: (matriz.totalDocumentalCentavos || 0) + (filial.totalDocumentalCentavos || 0),
  });
}

function fundirFornecedores(matriz, filial, limite = 10) {
  if (!matriz || !filial) throw new Error('DOCUMENTO_V3_FORNECEDORES_SOMA_AUSENTE');
  const n = Number.isInteger(Number(limite)) && Number(limite) > 0 ? Number(limite) : 10;
  const todos = Object.freeze(fundirListaParceiros(matriz.todos, filial.todos));
  return Object.freeze({
    compra: Object.freeze(todos.filter((item) => item.painel === 'compra').slice(0, n)),
    servico: Object.freeze(todos.filter((item) => item.painel === 'servico').slice(0, n)),
    todos,
    documentosSemValor: (matriz.documentosSemValor || 0) + (filial.documentosSemValor || 0),
    totalDocumentalCentavos: (matriz.totalDocumentalCentavos || 0) + (filial.totalDocumentalCentavos || 0),
  });
}

function unirEnquadramento(matriz, filial) {
  if (!matriz || !filial) throw new Error('DOCUMENTO_V3_ENQUADRAMENTO_SOMA_AUSENTE');
  const mapa = new Map();
  for (const card of [...(matriz.cards || []), ...(filial.cards || [])]) {
    const codigo = String(card.atividade?.codigo || '');
    if (!mapa.has(codigo)) mapa.set(codigo, card);
  }
  return Object.freeze({ ...matriz, cards: Object.freeze([...mapa.values()]) });
}

/**
 * RBT12 documental das saídas. A janela sempre tem doze posições: ausência de
 * nota é mês sem movimento, enquanto nota sem valor permanece pendência e não
 * vira receita zero silenciosa.
 */
function montarRbt12(documentos, janela, pa) {
  const competencias = (janela || []).map(String);
  const porMes = new Map(competencias.map((competencia) => [competencia, {
    competencia, servicoCentavos: 0, comercioCentavos: 0, outrosCentavos: 0,
    totalCentavos: 0, notas: 0, documentosSemValor: 0,
  }]));
  for (const doc of documentos || []) {
    if (doc.sentido !== 'saida' || !porMes.has(String(doc.competencia))) continue;
    const mes = porMes.get(String(doc.competencia));
    mes.notas += 1;
    if (!Number.isInteger(doc.valorTotalCentavos)) {
      mes.documentosSemValor += 1;
      continue;
    }
    mes.totalCentavos += doc.valorTotalCentavos;
    if (doc.familia === 'servico') mes.servicoCentavos += doc.valorTotalCentavos;
    else if (doc.familia === 'mercadoria') mes.comercioCentavos += doc.valorTotalCentavos;
    else mes.outrosCentavos += doc.valorTotalCentavos;
  }
  const meses = competencias.map((competencia) => Object.freeze(porMes.get(competencia)));
  const somar = (campo) => meses.reduce((total, mes) => total + mes[campo], 0);
  const totalCentavos = somar('totalCentavos');
  const totalServicoCentavos = somar('servicoCentavos');
  const totalComercioCentavos = somar('comercioCentavos');
  const totalOutrosCentavos = somar('outrosCentavos');
  if (totalCentavos !== totalServicoCentavos + totalComercioCentavos + totalOutrosCentavos) {
    throw new Error('DOCUMENTO_V3_RBT12_NAO_CONSERVA');
  }
  return Object.freeze({
    pa: String(pa || ''), meses: Object.freeze(meses), totalCentavos,
    totalServicoCentavos, totalComercioCentavos, totalOutrosCentavos,
    documentosSemValor: meses.reduce((total, mes) => total + mes.documentosSemValor, 0),
    temSplitTipo: totalServicoCentavos > 0 && totalComercioCentavos > 0,
    temOutros: totalOutrosCentavos > 0,
  });
}

/**
 * Acrescenta as colunas de estabelecimento sem alterar o RBT12 da matriz.
 * O total exibido no B0 soma matriz + filial; B1 continua lendo totalCentavos da matriz.
 */
function anexarEstabelecimentosRbt12(rbt12Matriz, rbt12Filial) {
  if (!rbt12Matriz || !rbt12Filial) throw new Error('DOCUMENTO_V3_RBT12_ESTABELECIMENTOS_AUSENTES');
  if (rbt12Matriz.meses.length !== 12 || rbt12Filial.meses.length !== 12) {
    throw new Error('DOCUMENTO_V3_RBT12_ESTABELECIMENTOS_JANELA');
  }
  if (String(rbt12Matriz.pa) !== String(rbt12Filial.pa)) {
    throw new Error('DOCUMENTO_V3_RBT12_ESTABELECIMENTOS_PA');
  }
  const meses = rbt12Matriz.meses.map((mes, indice) => {
    const filial = rbt12Filial.meses[indice];
    if (String(mes.competencia) !== String(filial.competencia)) {
      throw new Error('DOCUMENTO_V3_RBT12_ESTABELECIMENTOS_COMPETENCIA');
    }
    return Object.freeze({
      ...mes,
      matrizCentavos: mes.totalCentavos,
      filialCentavos: filial.totalCentavos,
    });
  });
  return Object.freeze({
    ...rbt12Matriz,
    temEstabelecimentos: true,
    meses: Object.freeze(meses),
    totalMatrizCentavos: rbt12Matriz.totalCentavos,
    totalFilialCentavos: rbt12Filial.totalCentavos,
    documentosSemValor: rbt12Matriz.documentosSemValor + rbt12Filial.documentosSemValor,
  });
}

function somarRbt12(matriz, filial) {
  if (!matriz || !filial) throw new Error('DOCUMENTO_V3_RBT12_SOMA_AUSENTE');
  if (matriz.meses.length !== 12 || filial.meses.length !== 12) {
    throw new Error('DOCUMENTO_V3_RBT12_SOMA_JANELA');
  }
  if (String(matriz.pa) !== String(filial.pa)) throw new Error('DOCUMENTO_V3_RBT12_SOMA_PA');
  const meses = matriz.meses.map((mes, indice) => {
    const outro = filial.meses[indice];
    if (String(mes.competencia) !== String(outro.competencia)) {
      throw new Error('DOCUMENTO_V3_RBT12_SOMA_COMPETENCIA');
    }
    const servicoCentavos = mes.servicoCentavos + outro.servicoCentavos;
    const comercioCentavos = mes.comercioCentavos + outro.comercioCentavos;
    const outrosCentavos = mes.outrosCentavos + outro.outrosCentavos;
    const totalCentavos = mes.totalCentavos + outro.totalCentavos;
    if (totalCentavos !== servicoCentavos + comercioCentavos + outrosCentavos) {
      throw new Error('DOCUMENTO_V3_RBT12_SOMA_NAO_CONSERVA');
    }
    return Object.freeze({
      competencia: mes.competencia,
      servicoCentavos, comercioCentavos, outrosCentavos, totalCentavos,
      notas: (mes.notas || 0) + (outro.notas || 0),
      documentosSemValor: mes.documentosSemValor + outro.documentosSemValor,
    });
  });
  const totalCentavos = matriz.totalCentavos + filial.totalCentavos;
  const totalServicoCentavos = matriz.totalServicoCentavos + filial.totalServicoCentavos;
  const totalComercioCentavos = matriz.totalComercioCentavos + filial.totalComercioCentavos;
  const totalOutrosCentavos = matriz.totalOutrosCentavos + filial.totalOutrosCentavos;
  return Object.freeze({
    pa: String(matriz.pa),
    meses: Object.freeze(meses),
    totalCentavos, totalServicoCentavos, totalComercioCentavos, totalOutrosCentavos,
    documentosSemValor: matriz.documentosSemValor + filial.documentosSemValor,
    temSplitTipo: totalServicoCentavos > 0 && totalComercioCentavos > 0,
    temOutros: totalOutrosCentavos > 0,
  });
}

function mesAtualDeSituacao(atual) {
  const comercio = Number((atual.bases || []).find((item) => item.chave === 'comercio')?.valorCentavos) || 0;
  const servico = Number((atual.bases || []).find((item) => item.chave === 'servico')?.valorCentavos) || 0;
  const totalCentavos = Number(atual.faturamentoMesCentavos) || 0;
  return Object.freeze({
    competencia: String(atual.competencia || ''),
    comercioCentavos: comercio,
    servicoCentavos: servico,
    outrosCentavos: Math.max(0, totalCentavos - comercio - servico),
    totalCentavos,
  });
}

function somarMesAtual(matriz, filial) {
  if (String(matriz.competencia) !== String(filial.competencia)) {
    throw new Error('DOCUMENTO_V3_MES_SOMA_COMPETENCIA');
  }
  const servicoCentavos = matriz.servicoCentavos + filial.servicoCentavos;
  const comercioCentavos = matriz.comercioCentavos + filial.comercioCentavos;
  const outrosCentavos = matriz.outrosCentavos + filial.outrosCentavos;
  const totalCentavos = matriz.totalCentavos + filial.totalCentavos;
  if (totalCentavos !== servicoCentavos + comercioCentavos + outrosCentavos) {
    throw new Error('DOCUMENTO_V3_MES_SOMA_NAO_CONSERVA');
  }
  return Object.freeze({
    competencia: matriz.competencia,
    servicoCentavos, comercioCentavos, outrosCentavos, totalCentavos,
  });
}

function somarSegregacaoIcms(matriz, filial) {
  if (!matriz && !filial) return null;
  const zerar = {
    totalComercioCentavos: 0, comStCentavos: 0, normalCentavos: 0,
    semIdentificacaoCentavos: 0, semStIdentificadaCentavos: 0,
  };
  const a = matriz || zerar;
  const b = filial || zerar;
  return Object.freeze({
    totalComercioCentavos: (a.totalComercioCentavos || 0) + (b.totalComercioCentavos || 0),
    comStCentavos: (a.comStCentavos || 0) + (b.comStCentavos || 0),
    normalCentavos: (a.normalCentavos || 0) + (b.normalCentavos || 0),
    semIdentificacaoCentavos: (a.semIdentificacaoCentavos || 0) + (b.semIdentificacaoCentavos || 0),
    semStIdentificadaCentavos: (a.semStIdentificadaCentavos || 0) + (b.semStIdentificadaCentavos || 0),
  });
}

function fundirLinhaEstabelecimento(matriz, filial) {
  const base = matriz || filial;
  const valorMatrizCentavos = matriz ? matriz.valorCentavos : 0;
  const valorFilialCentavos = filial ? filial.valorCentavos : 0;
  const descricoes = [...new Set([...(matriz?.descricoes || []), ...(filial?.descricoes || [])])];
  return Object.freeze({
    ...base,
    valorMatrizCentavos,
    valorFilialCentavos,
    valorCentavos: valorMatrizCentavos + valorFilialCentavos,
    notas: (matriz?.notas || 0) + (filial?.notas || 0),
    atividadeReferencia: matriz?.atividadeReferencia || filial?.atividadeReferencia || null,
    atividadesCompativeis: Object.freeze(matriz?.atividadesCompativeis || filial?.atividadesCompativeis || []),
    descricoes: Object.freeze(descricoes),
    codigos: Object.freeze(matriz?.codigos || filial?.codigos || []),
  });
}

/** Une emissão da matriz e da filial por chave, sem apagar a receita de cada uma. */
function anexarEstabelecimentosEmissao(emissaoMatriz, emissaoFilial) {
  if (!emissaoMatriz || !emissaoFilial) throw new Error('DOCUMENTO_V3_EMISSAO_ESTABELECIMENTOS_AUSENTES');
  const porChave = new Map();
  for (const linha of emissaoMatriz.linhas || []) porChave.set(linha.chave, { matriz: linha, filial: null });
  for (const linha of emissaoFilial.linhas || []) {
    const atual = porChave.get(linha.chave) || { matriz: null, filial: null };
    atual.filial = linha;
    porChave.set(linha.chave, atual);
  }
  let linhas = [...porChave.values()].map((par) => fundirLinhaEstabelecimento(par.matriz, par.filial));
  linhas.sort((a, b) => b.valorCentavos - a.valorCentavos || String(a.chave).localeCompare(String(b.chave)));
  const totalLinhasCentavos = linhas.reduce((soma, linha) => soma + linha.valorCentavos, 0);
  const pontos = camadaFiscalV3.ratearCentavos(10000, linhas.map((linha) => linha.valorCentavos));
  linhas = Object.freeze(linhas.map((linha, indice) => Object.freeze({
    ...linha,
    percentual: totalLinhasCentavos > 0 ? pontos[indice] / 100 : null,
  })));

  const porTipoMap = new Map();
  for (const linha of emissaoMatriz.porTipo || []) porTipoMap.set(linha.tipo, { matriz: linha, filial: null });
  for (const linha of emissaoFilial.porTipo || []) {
    const atual = porTipoMap.get(linha.tipo) || { matriz: null, filial: null };
    atual.filial = linha;
    porTipoMap.set(linha.tipo, atual);
  }
  const ordemTipos = { mercadoria: 0, servico: 1, indeterminado: 2 };
  let porTipo = [...porTipoMap.values()]
    .map((par) => fundirLinhaEstabelecimento(par.matriz, par.filial))
    .sort((a, b) => (ordemTipos[a.tipo] ?? 9) - (ordemTipos[b.tipo] ?? 9));
  const pontosTipo = camadaFiscalV3.ratearCentavos(10000, porTipo.map((linha) => linha.valorCentavos));
  porTipo = Object.freeze(porTipo.map((linha, indice) => Object.freeze({
    ...linha,
    percentual: totalLinhasCentavos > 0 ? pontosTipo[indice] / 100 : null,
  })));
  const totalTipos = porTipo.reduce((soma, linha) => soma + linha.valorCentavos, 0);
  if (totalTipos !== totalLinhasCentavos) {
    throw new Error(`DOCUMENTO_V3_EMISSAO_ESTABELECIMENTOS_NAO_CONSERVA: ${totalTipos} != ${totalLinhasCentavos}`);
  }
  return Object.freeze({
    ...emissaoMatriz,
    temEstabelecimentos: true,
    linhas,
    porTipo,
    totalLinhasCentavos,
    totalDocumentalCentavos: totalLinhasCentavos,
    totalMatrizCentavos: emissaoMatriz.totalLinhasCentavos || 0,
    totalFilialCentavos: emissaoFilial.totalLinhasCentavos || 0,
    documentosSemValor: (emissaoMatriz.documentosSemValor || 0) + (emissaoFilial.documentosSemValor || 0),
  });
}

/**
 * Acrescenta somente uma referência cadastral comprovável ao resumo. A operação
 * não vira CNAE: escolhe-se a ficha revisada compatível quando ela é única, ou
 * o CNAE principal quando ele está entre as fichas compatíveis.
 */
function referenciarAtividades(emissao, atividades = []) {
  const atividadesPorCnae = new Map((atividades || [])
    .map((atividade) => [String(atividade?.codigo || ''), atividade]));
  const referenciar = (linha) => {
    const candidatos = (linha.cnaesOperacionais || [])
      .map((cnae) => atividadesPorCnae.get(String(cnae)))
      .filter(Boolean);
    const referencia = candidatos.length === 1 ? candidatos[0] : null;
    return Object.freeze({
      ...linha,
      atividadeReferencia: referencia || null,
      atividadeStatus: referencia
        ? 'identificacao_operacional_unica'
        : (candidatos.length ? 'identificacao_operacional_multipla' : 'sem_identificacao_operacional'),
      atividadesCompativeis: Object.freeze(candidatos),
    });
  };

  const linhas = (emissao.linhas || []).map(referenciar);
  const porTipo = (emissao.porTipo || []).map((resumo) => {
    const referencias = [...new Map(linhas.filter((linha) => linha.tipo === resumo.tipo)
      .map((linha) => linha.atividadeReferencia).filter(Boolean)
      .map((atividade) => [atividade.codigo, atividade])).values()];
    const referencia = referencias.length === 1 ? referencias[0] : null;
    return Object.freeze({
      ...resumo,
      atividadeReferencia: referencia,
      atividadeStatus: referencia ? 'linhas_convergentes'
        : referencias.length > 1 ? 'multiplas_atividades_nas_linhas' : 'sem_referencia_nas_linhas',
      atividadesCompativeis: Object.freeze(referencias),
    });
  });
  return Object.freeze({ ...emissao, linhas: Object.freeze(linhas), porTipo: Object.freeze(porTipo) });
}

async function construirSemFaturamento({ dbPool, tenantSlug, retrato, periodoFiscalCompleto, periodoFiscal,
  periodoFiscalMes, entradas, saidas, empresaMotor, motor, consultarPerfilCnpj }) {
  const resolucao = Object.freeze({ parcelas: Object.freeze([]), provasPendentes: Object.freeze([]),
    estudo: null, semFaturamento: true });
  const emissaoBase = camadaFiscalV3.agregarEmissao({
    documentos: periodoFiscal.documentos, parcelas: [],
  });
  const emissaoAtividade = referenciarAtividades(emissaoBase, retrato.empresa.atividades);
  const topTomadoresBase = camadaFiscalV3.agregarTomadores({
    documentos: periodoFiscal.documentos, parcelas: [],
  });
  const topFornecedoresBase = camadaFiscalV3.agregarFornecedores({
    documentos: periodoFiscal.documentos,
  });
  const fornecedores = topFornecedoresBase.todos || [];
  const cadastrosFornecedores = new Map();
  const perfisFornecedores = await camadaFiscalV3.carregarPerfisCnpj({
    dbPool, tomadores: fornecedores, cadastrosOut: cadastrosFornecedores,
    consultarCnpj: consultarPerfilCnpj,
  });
  const topFornecedores = camadaFiscalV3.aplicarPerfisFornecedores(
    topFornecedoresBase, perfisFornecedores, cadastrosFornecedores
  );
  const rbt12 = montarRbt12(periodoFiscal.documentos, retrato.janela, retrato.competenciaFim);
  const mesAtual = montarRbt12(periodoFiscalMes.documentos,
    [retrato.competenciaFim], retrato.competenciaFim).meses[0];
  const segregacaoIcms = camadaFiscalV3.agregarSegregacaoIcms({
    documentos: periodoFiscalMes.documentos,
  });
  const tributosDocumentaisMes = camadaFiscalV3.agregarTributosDocumentais({
    documentos: periodoFiscalMes.documentos,
  });
  const situacaoAtual = montarSituacaoAtual({
    rbt12, mesAtual, empresa: retrato.empresa, segregacaoIcms,
  });
  const composicaoDas = montarComposicaoDas(situacaoAtual);
  const tabelasSimples = montarTabelasSimples(situacaoAtual);
  const baseSimulacao = montarBaseSimulacao({ situacaoAtual, composicaoDas });
  const enquadramentoLegal = montarEnquadramentoLegal({
    atividades: retrato.empresa.atividades,
    referenciaTotal: null,
    resolverCnae: (cnae) => motor.classificarAtividade({
      cnae,
      competencia: retrato.competenciaFim,
      descricao: retrato.empresa.atividades.find((atividade) => atividade.codigo === cnae)?.descricao,
    }),
  });
  const emissaoMesBase = camadaFiscalV3.agregarEmissao({
    documentos: periodoFiscalMes.documentos, parcelas: [],
  });
  const emissaoMesAtividade = referenciarAtividades(
    emissaoMesBase, retrato.empresa.atividades
  );
  const simulacao = montarSimulacaoV3({
    situacaoAtual, composicaoDas, emissao: emissaoMesAtividade, enquadramentoLegal,
  });
  const creditoCompras = motor.classificarCreditoCompras({ topFornecedores });
  const transicao = montarTransicao(composicaoDas);
  const topTomadores = topTomadoresBase;
  return concluirContexto({
    tenantSlug: String(tenantSlug).trim().toLowerCase(),
    versao: '3.001',
    empresa: retrato.empresa,
    competencia: {
      fim: retrato.competenciaFim, inicio: retrato.competenciaInicio,
      janela: retrato.janela, meses: retrato.meses,
      label: `${retrato.competenciaFim.slice(4, 6)}/${retrato.competenciaFim.slice(0, 4)}`,
    },
    emissao: { notas: saidas.notas, documentos: 0, itens: 0, itensSemValor: 0,
      total: 0, cnaePrincipal: empresaMotor.cnae },
    emissaoMes: Object.freeze({ competencia: retrato.competenciaFim, notas: 0,
      documentos: 0, itens: 0, itensSemValor: 0, totalCentavos: 0 }),
    fiscal: Object.freeze({ periodoCompleto: periodoFiscalCompleto,
      periodo: periodoFiscal, periodoRbt12: periodoFiscal,
      periodoMesReferencia: periodoFiscalMes, tributosDocumentaisMes, entradas, saidas }),
    emissaoAtividade, emissaoMesAtividade, topTomadores, topFornecedores,
    simulacao, creditoCompras, rbt12, situacaoAtual, composicaoDas,
    tabelasSimples, baseSimulacao, enquadramentoLegal, transicao,
    resolucao, resolucaoMes: resolucao, resumo: resumirParcelas([]),
    provasPendentes: [], estudo: null, _trace: [], _traceMesReferencia: [],
  });
}

/**
 * Monta o contexto completo. `tenantSlug` e `dbPool` vêm do chamador já
 * resolvidos; este módulo não escolhe tenant nem banco.
 */
async function construir({
  dbPool, empresaId, tenantSlug, competenciaSolicitada = null, userId = null, politicaId,
  consultarPerfilCnpj = null,
} = {}) {
  if (!String(tenantSlug || '').trim()) throw new Error('DOCUMENTO_V3_CONTEXTO_TENANT_AUSENTE');

  const retrato = await dadosV3.carregar({ dbPool, empresaId, competenciaSolicitada, userId });
  const cargaFiscal = await camadaFiscalV3.carregarPeriodo({
    dbPool, empresaId, tenantSlug,
    competencias: [...retrato.janela, retrato.competenciaFim],
  });
  const periodoFiscal = camadaFiscalV3.recortarPeriodo(cargaFiscal.periodo, retrato.janela);
  /* Dois contratos, uma única carga bruta:
     - RBT12 sustenta faturamento acumulado, alíquota atual e auditoria;
     - mês de referência sustenta segregação jurídica e simulação.
     O motor nunca escolhe ou infere esse recorte. */
  const periodoFiscalMes = camadaFiscalV3.recortarPeriodo(
    cargaFiscal.periodo, [retrato.competenciaFim]
  );
  const saidas = resumirFluxo(periodoFiscal.documentos, 'saida');
  const entradas = resumirFluxo(periodoFiscal.documentos, 'entrada');
  const ponte = camadaFiscalV3.paraMotorV3({
    ...periodoFiscal,
    documentos: periodoFiscal.documentos.filter((doc) => doc.sentido === 'saida'),
  });
  const { documentos: documentosFiscais, itensSemValor } = ponte;
  const empresaMotor = {
    cnae: cnaePrincipal(retrato.empresa.raw),
    atividades: retrato.empresa.atividades,
    socios: Array.isArray(retrato.empresa.raw?.socios) ? retrato.empresa.raw.socios : [],
  };
  const documentos = identificacaoOperacionalV3.prepararDocumentos({
    documentos: documentosFiscais,
    empresa: empresaMotor,
  });
  const totalCent = documentos.reduce((soma, doc) => soma + doc.itens.reduce(
    (subtotal, item) => subtotal + centavos(item.valor), 0), 0);
  const motor = motorV3.iniciar();
  if (!documentos.length) {
    return construirSemFaturamento({ dbPool, tenantSlug, retrato,
      periodoFiscalCompleto: cargaFiscal.periodo, periodoFiscal,
      periodoFiscalMes, entradas, saidas, empresaMotor, motor, consultarPerfilCnpj });
  }
  const { resolucao, trace } = motor.classificarPeriodo({
    documentos, empresa: empresaMotor, politicaId,
  });
  const emissaoBase = camadaFiscalV3.agregarEmissao({
    documentos: periodoFiscal.documentos,
    parcelas: resolucao?.parcelas,
  });
  const topTomadoresBase = camadaFiscalV3.agregarTomadores({
    documentos: periodoFiscal.documentos,
    parcelas: resolucao?.parcelas,
  });
  const tomadores = [...topTomadoresBase.venda, ...topTomadoresBase.servico];
  const perfisTomadores = await camadaFiscalV3.carregarPerfisCnpj({
    dbPool, tomadores, consultarCnpj: consultarPerfilCnpj,
  });
  const topTomadores = camadaFiscalV3.aplicarPerfisTomadores(topTomadoresBase, perfisTomadores);

  /* Fornecedores (C3) — o outro lado da mesma janela: quem emitiu a nota que a empresa
     tomou. O cache de CNPJ é o mesmo, então consultar o fornecedor não paga de novo
     por quem já apareceu como cliente. */
  const topFornecedoresBase = camadaFiscalV3.agregarFornecedores({
    documentos: periodoFiscal.documentos,
  });
  /* Consulta o CNPJ de TODOS, não só do top 10: o C4 precisa do regime de cada um. */
  const fornecedores = topFornecedoresBase.todos;
  /* O cadastro cru vem junto: o `regimeId` do fornecedor — que separa crédito confirmado
     de provável no C4 — depende de `opcaoSimples`/`opcaoMei`/`regimeRaw`, que a
     classificação do perfil já consumiu. Uma consulta, duas leituras. */
  const cadastrosFornecedores = new Map();
  const perfisFornecedores = await camadaFiscalV3.carregarPerfisCnpj({
    dbPool, tomadores: fornecedores, cadastrosOut: cadastrosFornecedores,
    consultarCnpj: consultarPerfilCnpj,
  });
  const topFornecedores = camadaFiscalV3.aplicarPerfisFornecedores(
    topFornecedoresBase,
    new Map([...perfisTomadores, ...perfisFornecedores]),
    cadastrosFornecedores
  );
  const rbt12 = montarRbt12(periodoFiscal.documentos, retrato.janela, retrato.competenciaFim);
  const mesAtual = montarRbt12(periodoFiscalMes.documentos,
    [retrato.competenciaFim], retrato.competenciaFim).meses[0];
  const segregacaoIcms = camadaFiscalV3.agregarSegregacaoIcms({
    documentos: periodoFiscalMes.documentos,
  });
  const tributosDocumentaisMes = camadaFiscalV3.agregarTributosDocumentais({
    documentos: periodoFiscalMes.documentos,
  });
  const situacaoAtual = montarSituacaoAtual({
    rbt12, mesAtual, empresa: retrato.empresa, segregacaoIcms,
  });
  const composicaoDas = montarComposicaoDas(situacaoAtual);
  const tabelasSimples = montarTabelasSimples(situacaoAtual);
  const baseSimulacao = montarBaseSimulacao({ situacaoAtual, composicaoDas });
  const enquadramentoLegal = montarEnquadramentoLegal({
    atividades: retrato.empresa.atividades,
    referenciaTotal: baseSimulacao.progressao.find((ano) => ano.pleno)?.total ?? null,
    resolverCnae: (cnae) => motor.classificarAtividade({
      cnae,
      competencia: retrato.competenciaFim,
      descricao: retrato.empresa.atividades.find((atividade) => atividade.codigo === cnae)?.descricao,
    }),
  });
  const emissaoAtividade = referenciarAtividades(
    emissaoBase, retrato.empresa.atividades
  );

  const ponteMes = camadaFiscalV3.paraMotorV3({
    ...periodoFiscalMes,
    documentos: periodoFiscalMes.documentos.filter((doc) => doc.sentido === 'saida'),
  });
  if (!ponteMes.documentos.length) {
    throw new Error('DOCUMENTO_V3_MES_REFERENCIA_SEM_ITENS_COM_VALOR');
  }
  const documentosMes = identificacaoOperacionalV3.prepararDocumentos({
    documentos: ponteMes.documentos,
    empresa: empresaMotor,
  });
  const classificacaoMes = motor.classificarPeriodo({
    documentos: documentosMes, empresa: empresaMotor, politicaId,
  });
  const totalItensMesCentavos = ponteMes.documentos.reduce((soma, doc) => soma + doc.itens.reduce(
    (subtotal, item) => subtotal + centavos(item.valor), 0), 0);
  const totalParcelasMesCentavos = (classificacaoMes.resolucao?.parcelas || [])
    .reduce((soma, parcela) => soma + centavos(parcela.valor), 0);
  if (totalParcelasMesCentavos !== totalItensMesCentavos) {
    throw new Error(`DOCUMENTO_V3_MES_NAO_CONSERVA_MOTOR: ${totalParcelasMesCentavos} != ${totalItensMesCentavos}`);
  }
  const emissaoMesBase = camadaFiscalV3.agregarEmissao({
    documentos: periodoFiscalMes.documentos,
    parcelas: classificacaoMes.resolucao?.parcelas,
  });
  if (emissaoMesBase.totalDocumentalCentavos !== totalItensMesCentavos) {
    throw new Error(`DOCUMENTO_V3_MES_NAO_CONSERVA_EMISSAO: ${emissaoMesBase.totalDocumentalCentavos} != ${totalItensMesCentavos}`);
  }
  const emissaoMesAtividade = referenciarAtividades(
    emissaoMesBase, retrato.empresa.atividades
  );

  /* A simulação recebe somente a emissão do mês de referência, nunca a emissão RBT12.
     Os segmentos jurídicos resolvidos item a item pelo Motor têm precedência; o cadastro
     serve apenas como referência para o que permaneceu sem vínculo fiscal resolvido. */
  const simulacao = montarSimulacaoV3({
    situacaoAtual, composicaoDas, emissao: emissaoMesAtividade, enquadramentoLegal,
  });
  /* Crédito nas compras (C4) — sai dos mesmos fornecedores do C3, agora com todos e não
     só o top 10: crédito de compra não é privilégio de fornecedor grande. */
  const creditoCompras = motor.classificarCreditoCompras({ topFornecedores });
  const transicao = montarTransicao(composicaoDas);
  return concluirContexto({
    tenantSlug: String(tenantSlug).trim().toLowerCase(),
    versao: '3.001',

    empresa: retrato.empresa,
    competencia: {
      fim: retrato.competenciaFim,
      inicio: retrato.competenciaInicio,
      janela: retrato.janela,
      meses: retrato.meses,
      label: `${retrato.competenciaFim.slice(4, 6)}/${retrato.competenciaFim.slice(0, 4)}`,
    },

    emissao: {
      notas: saidas.notas,
      documentos: documentos.length,
      itens: documentos.reduce((s, d) => s + d.itens.length, 0),
      itensSemValor,
      /** soma dos itens que entraram no cálculo, em reais */
      total: reais(totalCent),
      cnaePrincipal: empresaMotor.cnae,
    },
    emissaoMes: Object.freeze({
      competencia: retrato.competenciaFim,
      notas: periodoFiscalMes.documentos.filter((doc) => doc.sentido === 'saida').length,
      documentos: documentosMes.length,
      itens: documentosMes.reduce((soma, doc) => soma + doc.itens.length, 0),
      itensSemValor: ponteMes.itensSemValor,
      totalCentavos: emissaoMesBase.totalDocumentalCentavos,
    }),

    fiscal: Object.freeze({
      periodoCompleto: cargaFiscal.periodo,
      periodo: periodoFiscal,
      periodoRbt12: periodoFiscal,
      periodoMesReferencia: periodoFiscalMes,
      tributosDocumentaisMes,
      entradas,
      saidas,
    }),
    emissaoAtividade,
    emissaoMesAtividade,
    topTomadores,
    topFornecedores,
    simulacao,
    creditoCompras,
    rbt12,
    situacaoAtual,
    composicaoDas,
    tabelasSimples,
    baseSimulacao,
    enquadramentoLegal,
    transicao,

    /** Veredito do motor, sem tradução. Bloco lê daqui. */
    resolucao,
    resolucaoMes: classificacaoMes.resolucao,
    resumo: resumirParcelas(resolucao?.parcelas),
    provasPendentes: resolucao?.provasPendentes || [],
    estudo: resolucao?.estudo || null,

    /** Rastro do motor — diagnóstico, nunca conteúdo de cliente. */
    _trace: trace || [],
    _traceMesReferencia: classificacaoMes.trace || [],
  });
}

module.exports = {
  construir,
  resumirParcelas,
  resumirFluxo,
  somarFluxo,
  fundirTomadores,
  fundirFornecedores,
  unirEnquadramento,
  referenciarAtividades,
  montarRbt12,
  anexarEstabelecimentosRbt12,
  somarRbt12,
  mesAtualDeSituacao,
  somarMesAtual,
  somarSegregacaoIcms,
  anexarEstabelecimentosEmissao,
  centavos,
  reais,
};
