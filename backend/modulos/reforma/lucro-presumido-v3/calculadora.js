'use strict';

/**
 * Calculadora nova do Lucro Presumido.
 *
 * Calcula IRPJ, adicional de IRPJ, CSLL, PIS e Cofins, incorpora os valores
 * documentais de ISS, ICMS e IPI entregues pelo Organizador e projeta a Reforma
 * sobre os fatores da LC 214 já resolvidos pelo Motor V3. A entrada já vem
 * classificada; este arquivo não interpreta CNAE, código fiscal, texto da nota
 * ou condição jurídica.
 */

const VERSAO = '1.4.0-transicao-documentais';
const PARAMETROS_PADRAO = require('../../../data/reforma_tributaria/lucro_presumido_parametros_simulacao.json');
const MODIFICADORES_DOC = require('../../../data/auditoria_fiscal/LP_V1/modificadores_temporais.json');
const REGRAS_EMPRESA_DOC = require('../../../data/auditoria_fiscal/LP_V1/regras_empresa.json');
const REGRAS_TRIBUTOS_LP = require('../../../data/auditoria_fiscal/LP_TRIBUTOS_V1/regras_uso_documental.json');

const BP_TOTAL = 10000n;
const FATOR_ESCALA = 1000000n;

function resolverParametros(parametros = PARAMETROS_PADRAO) {
  const atual = parametros?.situacao_atual;
  const taxas = atual?.aliquotas_bp;
  const valores = {
    irpj: taxas?.irpj,
    adicionalIrpj: taxas?.adicional_irpj,
    csll: taxas?.csll,
    pisCumulativo: taxas?.pis_cumulativo,
    cofinsCumulativa: taxas?.cofins_cumulativa,
  };
  for (const [campo, valor] of Object.entries(valores)) inteiroSeguro(valor, `PARAMETRO_${campo}`);
  inteiroSeguro(atual?.limite_adicional_irpj_por_mes_centavos, 'PARAMETRO_LIMITE_ADICIONAL');
  return Object.freeze({
    schema: parametros.schema,
    versao: parametros.versao,
    aliquotasBp: Object.freeze(valores),
    limiteAdicionalIrpjMesCentavos: atual.limite_adicional_irpj_por_mes_centavos,
    reformaConsumo: parametros.reforma_consumo,
  });
}

function inteiroSeguro(valor, campo, { permiteNegativo = false } = {}) {
  if (!Number.isSafeInteger(valor) || (!permiteNegativo && valor < 0)) {
    throw new Error(`REFORMA_LP_CALCULADORA_${campo}_INVALIDO`);
  }
  return valor;
}

/** Multiplica centavos por pontos-base com arredondamento comercial exato. */
function aplicarPontosBase(valorCentavos, pontosBase) {
  inteiroSeguro(valorCentavos, 'VALOR_CENTAVOS', { permiteNegativo: true });
  inteiroSeguro(pontosBase, 'PONTOS_BASE');
  const sinal = valorCentavos < 0 ? -1n : 1n;
  const produto = BigInt(Math.abs(valorCentavos)) * BigInt(pontosBase);
  const arredondado = (produto + (BP_TOTAL / 2n)) / BP_TOTAL;
  const resultado = Number(arredondado * sinal);
  if (!Number.isSafeInteger(resultado)) throw new Error('REFORMA_LP_CALCULADORA_OVERFLOW');
  return resultado;
}

function fatorInteiro(fator) {
  const numero = Number(fator);
  if (!Number.isFinite(numero) || numero < 0 || numero > 1) {
    throw new Error('REFORMA_LP_CALCULADORA_FATOR_LC214_INVALIDO');
  }
  return BigInt(Math.round(numero * Number(FATOR_ESCALA)));
}

/** Aplica a alíquota e o fator da LC 214 em uma única operação de arredondamento. */
function aplicarPontosBaseComFator(valorCentavos, pontosBase, fator) {
  inteiroSeguro(valorCentavos, 'VALOR_CENTAVOS', { permiteNegativo: true });
  inteiroSeguro(pontosBase, 'PONTOS_BASE');
  const sinal = valorCentavos < 0 ? -1n : 1n;
  const produto = BigInt(Math.abs(valorCentavos)) * BigInt(pontosBase) * fatorInteiro(fator);
  const divisor = BP_TOTAL * FATOR_ESCALA;
  const resultado = Number(((produto + (divisor / 2n)) / divisor) * sinal);
  if (!Number.isSafeInteger(resultado)) throw new Error('REFORMA_LP_CALCULADORA_OVERFLOW');
  return resultado;
}

function agruparParcelas(parcelas) {
  const grupos = new Map();
  for (const parcela of parcelas || []) {
    const receita = inteiroSeguro(parcela.receitaCentavos, 'RECEITA_PARCELA', { permiteNegativo: true });
    const irpj = inteiroSeguro(parcela.presuncaoIrpjBp, 'PRESUNCAO_IRPJ');
    const csll = inteiroSeguro(parcela.presuncaoCsllBp, 'PRESUNCAO_CSLL');
    const chave = `${irpj}|${csll}`;
    const grupo = grupos.get(chave) || {
      presuncaoIrpjBp: irpj,
      presuncaoCsllBp: csll,
      receitaCentavos: 0,
      parcelas: 0,
    };
    grupo.receitaCentavos += receita;
    grupo.parcelas += 1;
    grupos.set(chave, grupo);
  }
  return [...grupos.values()];
}

function competenciaNumerica(competencia) {
  const valor = String(competencia?.fim || competencia || '').replace(/\D/g, '').slice(0, 6);
  return /^20\d{4}$/.test(valor) ? Number(valor) : null;
}

function modificadorAtivo(modificador, competencia) {
  const atual = competenciaNumerica(competencia);
  if (!atual) return false;
  const inicio = competenciaNumerica(modificador.inicio_efeitos);
  const fim = modificador.fim_efeitos ? competenciaNumerica(modificador.fim_efeitos) : null;
  return atual >= inicio && (fim == null || atual <= fim);
}

function percentualMajorado(modificador, percentualBp) {
  const tabelado = modificador.percentuais_resultantes_bp?.[String(percentualBp)];
  if (Number.isInteger(tabelado)) return tabelado;
  const multiplicador = modificador.multiplicador_percentual_presuncao;
  return Math.round((percentualBp * multiplicador.numerador) / multiplicador.denominador);
}

/** Rateia o excesso entre atividades por maior resto, preservando cada centavo. */
function ratearExcesso(excessoCentavos, grupos) {
  if (!excessoCentavos) return grupos.map(() => 0);
  const pesos = grupos.map((grupo) => Math.max(0, grupo.receitaCentavos));
  const total = pesos.reduce((soma, valor) => soma + valor, 0);
  if (total <= 0 || excessoCentavos > total) {
    throw new Error('REFORMA_LP_CALCULADORA_RATEIO_MAJ_ORACAO_INVALIDO');
  }
  const partes = pesos.map((peso, indice) => {
    const exato = (excessoCentavos * peso) / total;
    const base = Math.floor(exato);
    return { indice, base, resto: exato - base };
  });
  let falta = excessoCentavos - partes.reduce((soma, item) => soma + item.base, 0);
  partes.sort((a, b) => b.resto - a.resto || a.indice - b.indice);
  for (let i = 0; i < falta; i += 1) partes[i].base += 1;
  return partes.sort((a, b) => a.indice - b.indice).map((item) => item.base);
}

function limiteModificadorPeriodo(modificador, mesesPeriodo) {
  if (mesesPeriodo === 3 && Number.isInteger(modificador.limite_trimestral_referencia_centavos)) {
    return modificador.limite_trimestral_referencia_centavos;
  }
  return Math.round((modificador.limite_anual_receita_centavos * mesesPeriodo) / 12);
}

function aplicarModificadorPorTributo({ grupos, receitaPeriodoCentavos, mesesPeriodo,
  competencia, tributo, aplicar = true }) {
  const modificador = MODIFICADORES_DOC.modificadores.find((item) =>
    item.tributo === tributo && modificadorAtivo(item, competencia));
  if (!aplicar || !modificador) {
    return { modificador: null, limiteCentavos: null, excessoCentavos: 0,
      grupos: grupos.map((grupo) => ({ ...grupo, receitaMajoradaCentavos: 0 })) };
  }
  const limiteCentavos = limiteModificadorPeriodo(modificador, mesesPeriodo);
  const excessoCentavos = Math.min(
    Math.max(0, receitaPeriodoCentavos - limiteCentavos),
    Math.max(0, receitaPeriodoCentavos)
  );
  const rateio = ratearExcesso(excessoCentavos, grupos);
  return {
    modificador,
    limiteCentavos,
    excessoCentavos,
    grupos: grupos.map((grupo, indice) => ({
      ...grupo,
      receitaMajoradaCentavos: rateio[indice],
    })),
  };
}

function baseComModificador(grupo, tributo, aplicacao) {
  const campo = tributo === 'IRPJ' ? 'presuncaoIrpjBp' : 'presuncaoCsllBp';
  const percentualNormal = grupo[campo];
  const majorada = grupo.receitaMajoradaCentavos || 0;
  const normal = grupo.receitaCentavos - majorada;
  const percentualMajoradoBp = aplicacao.modificador
    ? percentualMajorado(aplicacao.modificador, percentualNormal) : percentualNormal;
  return {
    baseCentavos: aplicarPontosBase(normal, percentualNormal)
      + aplicarPontosBase(majorada, percentualMajoradoBp),
    receitaNormalCentavos: normal,
    receitaMajoradaCentavos: majorada,
    percentualNormalBp: percentualNormal,
    percentualMajoradoBp,
  };
}

function calcularTributosFederaisAtuais({
  parcelas, receitasMensaisCentavos, mesesPeriodo, parametros = PARAMETROS_PADRAO,
  competencia = null, aplicarModificadoresTemporais = false,
} = {}) {
  const politica = resolverParametros(parametros);
  const aliquotas = politica.aliquotasBp;
  if (!Array.isArray(parcelas) || !parcelas.length) {
    throw new Error('REFORMA_LP_CALCULADORA_PARCELAS_AUSENTES');
  }
  if (!Array.isArray(receitasMensaisCentavos) || !receitasMensaisCentavos.length) {
    throw new Error('REFORMA_LP_CALCULADORA_RECEITAS_MENSAIS_AUSENTES');
  }
  const meses = mesesPeriodo == null ? receitasMensaisCentavos.length : mesesPeriodo;
  if (!Number.isInteger(meses) || meses < 1 || meses > 3
    || receitasMensaisCentavos.length !== meses) {
    throw new Error('REFORMA_LP_CALCULADORA_PERIODO_INVALIDO');
  }
  receitasMensaisCentavos.forEach((valor) => inteiroSeguro(valor, 'RECEITA_MENSAL'));
  const receitaPeriodoCentavos = receitasMensaisCentavos.reduce((soma, valor) => soma + valor, 0);
  const grupos = agruparParcelas(parcelas);
  const receitaParcelasCentavos = grupos.reduce((soma, grupo) => soma + grupo.receitaCentavos, 0);
  if (receitaParcelasCentavos !== receitaPeriodoCentavos) {
    throw new Error(`REFORMA_LP_CALCULADORA_NAO_CONSERVA_RECEITA: ${receitaParcelasCentavos} != ${receitaPeriodoCentavos}`);
  }

  const aplicacaoIrpj = aplicarModificadorPorTributo({ grupos, receitaPeriodoCentavos,
    mesesPeriodo: meses, competencia, tributo: 'IRPJ', aplicar: aplicarModificadoresTemporais });
  const aplicacaoCsll = aplicarModificadorPorTributo({ grupos, receitaPeriodoCentavos,
    mesesPeriodo: meses, competencia, tributo: 'CSLL', aplicar: aplicarModificadoresTemporais });
  const bases = grupos.map((grupo, indice) => {
    const irpj = baseComModificador(aplicacaoIrpj.grupos[indice], 'IRPJ', aplicacaoIrpj);
    const csll = baseComModificador(aplicacaoCsll.grupos[indice], 'CSLL', aplicacaoCsll);
    return { ...grupo, baseIrpjCentavos: irpj.baseCentavos,
      baseCsllCentavos: csll.baseCentavos, modificadorIrpj: irpj, modificadorCsll: csll };
  });
  const baseIrpjCentavos = bases.reduce((soma, grupo) => soma + grupo.baseIrpjCentavos, 0);
  const baseCsllCentavos = bases.reduce((soma, grupo) => soma + grupo.baseCsllCentavos, 0);
  const limiteAdicionalCentavos = politica.limiteAdicionalIrpjMesCentavos * meses;
  const excedenteAdicionalCentavos = Math.max(0, baseIrpjCentavos - limiteAdicionalCentavos);
  const irpjCentavos = aplicarPontosBase(Math.max(0, baseIrpjCentavos), aliquotas.irpj);
  const adicionalIrpjCentavos = aplicarPontosBase(
    excedenteAdicionalCentavos, aliquotas.adicionalIrpj
  );
  const csllCentavos = aplicarPontosBase(Math.max(0, baseCsllCentavos), aliquotas.csll);
  const pisPorMesCentavos = receitasMensaisCentavos.map((receita) =>
    aplicarPontosBase(receita, aliquotas.pisCumulativo));
  const cofinsPorMesCentavos = receitasMensaisCentavos.map((receita) =>
    aplicarPontosBase(receita, aliquotas.cofinsCumulativa));
  const pisCentavos = pisPorMesCentavos.reduce((soma, valor) => soma + valor, 0);
  const cofinsCentavos = cofinsPorMesCentavos.reduce((soma, valor) => soma + valor, 0);
  const totalCentavos = irpjCentavos + adicionalIrpjCentavos + csllCentavos
    + pisCentavos + cofinsCentavos;

  return Object.freeze({
    schema: 'lucro_presumido_tributos_federais_atuais_v1',
    parametros: Object.freeze({ schema: politica.schema, versao: politica.versao }),
    receitaPeriodoCentavos,
    receitasMensaisCentavos: Object.freeze([...receitasMensaisCentavos]),
    mesesPeriodo: meses,
    bases: Object.freeze(bases.map(Object.freeze)),
    baseIrpjCentavos,
    baseCsllCentavos,
    limiteAdicionalCentavos,
    excedenteAdicionalCentavos,
    modificadoresTemporais: Object.freeze({
      aplicados: aplicarModificadoresTemporais,
      irpj: Object.freeze({ id: aplicacaoIrpj.modificador?.id || null,
        limiteCentavos: aplicacaoIrpj.limiteCentavos,
        excessoCentavos: aplicacaoIrpj.excessoCentavos }),
      csll: Object.freeze({ id: aplicacaoCsll.modificador?.id || null,
        limiteCentavos: aplicacaoCsll.limiteCentavos,
        excessoCentavos: aplicacaoCsll.excessoCentavos }),
      exclusoesParagrafo8Confirmadas: false,
    }),
    tributos: Object.freeze({
      irpj: Object.freeze({ aliquotaBp: aliquotas.irpj, valorCentavos: irpjCentavos }),
      adicionalIrpj: Object.freeze({
        aliquotaBp: aliquotas.adicionalIrpj,
        valorCentavos: adicionalIrpjCentavos,
      }),
      csll: Object.freeze({ aliquotaBp: aliquotas.csll, valorCentavos: csllCentavos }),
      pis: Object.freeze({
        aliquotaBp: aliquotas.pisCumulativo,
        porMesCentavos: Object.freeze(pisPorMesCentavos),
        valorCentavos: pisCentavos,
      }),
      cofins: Object.freeze({
        aliquotaBp: aliquotas.cofinsCumulativa,
        porMesCentavos: Object.freeze(cofinsPorMesCentavos),
        valorCentavos: cofinsCentavos,
      }),
    }),
    totalCentavos,
  });
}

function statusTributoDocumental(tributo) {
  const elegiveis = inteiroSeguro(
    Number(tributo?.registrosElegiveis || 0), 'TRIBUTO_DOCUMENTAL_ELEGIVEIS'
  );
  const comValor = inteiroSeguro(
    Number(tributo?.registrosComValor || 0), 'TRIBUTO_DOCUMENTAL_COM_VALOR'
  );
  if (comValor > elegiveis) {
    throw new Error('REFORMA_LP_CALCULADORA_COBERTURA_DOCUMENTAL_INVALIDA');
  }
  if (!elegiveis) return 'sem_documento_elegivel';
  if (!comValor) return 'sem_valor_documental';
  return comValor === elegiveis ? 'documental_completo' : 'documental_parcial';
}

/**
 * Lê somente o agregado documental já entregue pelo Organizador LP.
 * Não estima alíquota nem completa imposto ausente.
 */
function extrairTributosDocumentais(pacote, mesesPeriodo = 3) {
  if (!Number.isInteger(mesesPeriodo) || mesesPeriodo < 1 || mesesPeriodo > 3) {
    throw new Error('REFORMA_LP_CALCULADORA_MESES_DOCUMENTAIS_INVALIDOS');
  }
  const agregado = pacote?.fiscal?.fiscal?.tributosDocumentaisMes;
  if (!agregado) {
    return Object.freeze({
      schema: 'lucro_presumido_tributos_documentais_calculo_v1',
      origem: 'ausente_no_organizador',
      mesesPeriodo,
      tributos: Object.freeze({}),
      totalMesCentavos: 0,
      totalPeriodoCentavos: 0,
    });
  }
  if (agregado.schema !== 'tributos_documentais_v1') {
    throw new Error('REFORMA_LP_CALCULADORA_TRIBUTOS_DOCUMENTAIS_INVALIDOS');
  }
  const saida = agregado.porSentido?.saida || {};
  const tributos = Object.fromEntries(['iss', 'icms', 'ipi'].map((id) => {
    const origem = saida[id] || {};
    const valorMesCentavos = inteiroSeguro(
      Number(origem.valorCentavos || 0),
      `TRIBUTO_DOCUMENTAL_${id.toUpperCase()}`,
      { permiteNegativo: true }
    );
    const registrosElegiveis = inteiroSeguro(
      Number(origem.registrosElegiveis || 0),
      `TRIBUTO_DOCUMENTAL_${id.toUpperCase()}_ELEGIVEIS`
    );
    const registrosComValor = inteiroSeguro(
      Number(origem.registrosComValor || 0),
      `TRIBUTO_DOCUMENTAL_${id.toUpperCase()}_COM_VALOR`
    );
    return [id, Object.freeze({
      origem: 'notas_fiscais',
      status: statusTributoDocumental(origem),
      registrosElegiveis,
      registrosComValor,
      registrosSemValor: registrosElegiveis - registrosComValor,
      valorMesCentavos,
      valorPeriodoCentavos: inteiroSeguro(
        valorMesCentavos * mesesPeriodo,
        `TRIBUTO_DOCUMENTAL_${id.toUpperCase()}_PERIODO`,
        { permiteNegativo: true }
      ),
    })];
  }));
  const totalMesCentavos = Object.values(tributos)
    .reduce((soma, tributo) => soma + tributo.valorMesCentavos, 0);
  return Object.freeze({
    schema: 'lucro_presumido_tributos_documentais_calculo_v1',
    origem: 'contexto.fiscal.tributosDocumentaisMes',
    mesesPeriodo,
    tributos: Object.freeze(tributos),
    totalMesCentavos,
    totalPeriodoCentavos: inteiroSeguro(
      totalMesCentavos * mesesPeriodo,
      'TRIBUTOS_DOCUMENTAIS_TOTAL_PERIODO',
      { permiteNegativo: true }
    ),
  });
}

/**
 * Completa somente tributo sem nenhum valor documental. A nota sempre vence;
 * cobertura parcial também bloqueia o manual para impedir dupla contagem.
 */
function resolverTributosComplementares({
  pacote, mesesPeriodo = 3, receitaMesCentavos, tributosManuais = null,
} = {}) {
  inteiroSeguro(receitaMesCentavos, 'RECEITA_MES_TRIBUTOS_COMPLEMENTARES');
  const documentais = extrairTributosDocumentais(pacote, mesesPeriodo);
  const manuais = tributosManuais || {};
  const campos = {
    iss: { nome: 'issPercentualBp', modo: 'percentual' },
    icms: { nome: 'icmsValorMesCentavos', modo: 'valor' },
    ipi: { nome: 'ipiValorMesCentavos', modo: 'valor' },
  };
  const tributos = Object.fromEntries(Object.entries(campos).map(([id, campo]) => {
    const documental = documentais.tributos[id] || {
      origem: 'notas_fiscais', status: 'sem_documento_elegivel', registrosElegiveis: 0,
      registrosComValor: 0, registrosSemValor: 0, valorMesCentavos: 0,
      valorPeriodoCentavos: 0,
    };
    const manualInformado = manuais[campo.nome] !== null && manuais[campo.nome] !== undefined;
    if (documental.registrosComValor > 0 || !manualInformado) {
      return [id, Object.freeze({
        ...documental,
        origemEfetiva: documental.registrosComValor > 0 ? 'notas_fiscais' : 'ausente',
        manualInformado,
        manualIgnorado: Boolean(documental.registrosComValor > 0 && manualInformado),
        motivoManualIgnorado: documental.registrosComValor > 0 && manualInformado
          ? 'valor_documental_tem_prioridade' : null,
      })];
    }
    const informado = inteiroSeguro(Number(manuais[campo.nome]), `TRIBUTO_MANUAL_${id.toUpperCase()}`);
    if (campo.modo === 'percentual' && (informado < 200 || informado > 500)) {
      throw new Error('REFORMA_LP_CALCULADORA_ISS_MANUAL_FORA_DE_2_A_5');
    }
    const valorMesCentavos = campo.modo === 'percentual'
      ? aplicarPontosBase(receitaMesCentavos, informado)
      : informado;
    return [id, Object.freeze({
      ...documental,
      origem: 'preenchimento_manual',
      origemEfetiva: 'preenchimento_manual',
      status: 'manual_aplicado',
      manualInformado: true,
      manualIgnorado: false,
      motivoManualIgnorado: null,
      percentualBp: campo.modo === 'percentual' ? informado : null,
      valorMesCentavos,
      valorPeriodoCentavos: inteiroSeguro(
        valorMesCentavos * mesesPeriodo,
        `TRIBUTO_MANUAL_${id.toUpperCase()}_PERIODO`
      ),
    })];
  }));
  const totalMesCentavos = Object.values(tributos)
    .reduce((soma, tributo) => soma + tributo.valorMesCentavos, 0);
  return Object.freeze({
    schema: 'lucro_presumido_tributos_complementares_calculo_v1',
    origem: 'documental_com_fallback_manual',
    mesesPeriodo,
    tributos: Object.freeze(tributos),
    totalMesCentavos,
    totalPeriodoCentavos: inteiroSeguro(
      totalMesCentavos * mesesPeriodo,
      'TRIBUTOS_COMPLEMENTARES_TOTAL_PERIODO',
      { permiteNegativo: true }
    ),
  });
}

function adicionarTributosDocumentais(calculoFederal, documentais) {
  const tributosDocumentais = Object.fromEntries(
    Object.entries(documentais.tributos).map(([id, tributo]) => [id, Object.freeze({
      ...tributo,
      valorCentavos: tributo.valorPeriodoCentavos,
    })])
  );
  return Object.freeze({
    ...calculoFederal,
    tributos: Object.freeze({ ...calculoFederal.tributos, ...tributosDocumentais }),
    tributosDocumentais: documentais,
    totalFederalCentavos: calculoFederal.totalCentavos,
    totalTributosDocumentaisCentavos: documentais.totalPeriodoCentavos,
    totalCentavos: calculoFederal.totalCentavos + documentais.totalPeriodoCentavos,
  });
}

function hipotesePadrao(linha) {
  const hipoteses = linha.hipoteses || [];
  const alternativaDeclarada = hipoteses.find((item) => item.papel === 'alternativa_sem_condicao');
  if (alternativaDeclarada) return alternativaDeclarada;
  for (const condicionada of hipoteses.filter((item) => item.modo === 'hipotese_condicionada')) {
    const categoriaPadrao = condicionada.apresentacaoCliente?.cenario_sem_hipotese?.categoria_id;
    const correspondente = hipoteses.find((item) => item.categoriaId === categoriaPadrao);
    if (correspondente) return correspondente;
  }
  return hipoteses.find((item) => item.modo !== 'alerta_impedimento') || hipoteses[0] || null;
}

function selecoesDaClassificacao(classificacao) {
  const linhas = classificacao?.linhas || [];
  if (!linhas.length) return [];
  if (linhas.some((linha) => linha.status === 'pendente_dados')) {
    return [{ id: 'pendente_dados', status: 'pendente_dados', escolhas: [] }];
  }
  if (linhas.some((linha) => linha.hipoteses.some((item) => item.modo === 'alerta_impedimento'))) {
    return [{ id: 'alerta_impedimento', status: 'alerta_impedimento', escolhas: [] }];
  }

  const padrao = linhas.map((linha, indice) => ({
    linhaId: `${indice}:${linha.chave}`,
    linha,
    hipotese: hipotesePadrao(linha),
  }));
  const selecoes = [{ id: 'cenario_padrao', status: 'calculavel', escolhas: padrao }];
  const categoriasCondicionadas = [...new Set(linhas.flatMap((linha) =>
    linha.hipoteses.filter((item) => item.modo === 'hipotese_condicionada')
      .map((item) => item.categoriaId)))];

  for (const categoriaId of categoriasCondicionadas) {
    const escolhas = padrao.map((escolha) => ({
      ...escolha,
      hipotese: escolha.linha.hipoteses.find((item) => item.categoriaId === categoriaId)
        || escolha.hipotese,
    }));
    selecoes.push({ id: `com_${categoriaId}`, status: 'calculavel', escolhas });
  }
  if (categoriasCondicionadas.length > 1) {
    const escolhas = padrao.map((escolha) => ({
      ...escolha,
      hipotese: escolha.linha.hipoteses.find((item) => item.modo === 'hipotese_condicionada')
        || escolha.hipotese,
    }));
    selecoes.push({ id: 'com_todas_hipoteses_condicionadas', status: 'calculavel', escolhas });
  }
  return selecoes;
}

function regraIrpj16() {
  return REGRAS_EMPRESA_DOC.regras.find((item) => item.id === 'irpj_servicos_gerais_ate_120_mil');
}

function adicionarCenarioIrpj16(selecoes, receitaMesCentavos) {
  const regra = regraIrpj16();
  const padrao = selecoes.find((item) => item.id === 'cenario_padrao' && item.status === 'calculavel');
  if (!padrao || !regra) return selecoes;
  const categorias = padrao.escolhas.map((item) => item.hipotese?.categoriaId).filter(Boolean);
  const todasAdmitidas = categorias.length === padrao.escolhas.length
    && categorias.every((id) => regra.categorias_admitidas.includes(id));
  const temExcluida = categorias.some((id) => regra.categorias_excluidas_expressamente.includes(id));
  const receitaAnualProjetadaCentavos = receitaMesCentavos * 12;
  if (!todasAdmitidas || temExcluida || receitaAnualProjetadaCentavos > regra.limite_receita_anual_centavos) {
    return selecoes;
  }
  return [...selecoes, {
    id: 'com_irpj_servicos_16_ate_120_mil',
    status: 'calculavel',
    regraEmpresa: regra,
    substituirIrpjBp: regra.presuncao_substituta_bp,
    escolhas: padrao.escolhas,
  }];
}

function calcularSituacaoAtualProjetada({
  classificacao, pacote = null, mesesPeriodo = 3, parametros = PARAMETROS_PADRAO,
  aplicarModificadoresTemporais = true, tributosManuais = null,
} = {}) {
  if (!classificacao || classificacao.schema !== 'lucro_presumido_classificacao_hipoteses_v1') {
    throw new Error('REFORMA_LP_CALCULADORA_CLASSIFICACAO_INVALIDA');
  }
  if (!Number.isInteger(mesesPeriodo) || mesesPeriodo < 1 || mesesPeriodo > 3) {
    throw new Error('REFORMA_LP_CALCULADORA_MESES_PROJECAO_INVALIDOS');
  }
  const receitaMesCentavos = inteiroSeguro(
    classificacao.resumo.totalDocumentalCentavos,
    'RECEITA_MES'
  );
  const selecoes = adicionarCenarioIrpj16(
    selecoesDaClassificacao(classificacao), receitaMesCentavos
  );
  const tributosDocumentais = resolverTributosComplementares({
    pacote, mesesPeriodo, receitaMesCentavos, tributosManuais,
  });
  const cenarios = selecoes.map((selecao) => {
    if (selecao.status !== 'calculavel') return Object.freeze(selecao);
    const parcelas = selecao.escolhas.map((escolha) => {
      if (!escolha.hipotese) throw new Error('REFORMA_LP_CALCULADORA_HIPOTESE_AUSENTE');
      return {
        linhaId: escolha.linhaId,
        categoriaId: escolha.hipotese.categoriaId,
        receitaCentavos: escolha.linha.valorCentavos * mesesPeriodo,
        presuncaoIrpjBp: selecao.substituirIrpjBp
          || escolha.hipotese.presuncaoBaseBp.irpj,
        presuncaoCsllBp: escolha.hipotese.presuncaoBaseBp.csll,
      };
    });
    const calculoFederal = calcularTributosFederaisAtuais({
      parcelas,
      receitasMensaisCentavos: Array(mesesPeriodo).fill(receitaMesCentavos),
      mesesPeriodo,
      parametros,
      competencia: classificacao.competencia,
      aplicarModificadoresTemporais,
    });
    return Object.freeze({
      id: selecao.id,
      status: selecao.status,
      regraEmpresa: selecao.regraEmpresa || null,
      escolhas: Object.freeze(parcelas.map(Object.freeze)),
      calculo: adicionarTributosDocumentais(calculoFederal, tributosDocumentais),
    });
  });
  return Object.freeze({
    schema: 'lucro_presumido_situacao_atual_projetada_v1',
    versaoCalculadora: VERSAO,
    competenciaBase: classificacao.competencia,
    modo: 'projecao_da_competencia_constante_no_periodo',
    mesesPeriodo,
    receitaMesCentavos,
    tributosDocumentais,
    cenarios: Object.freeze(cenarios),
    escopo: Object.freeze({
      incluidos: Object.freeze([
        'IRPJ', 'adicional_IRPJ', 'CSLL', 'PIS', 'COFINS',
        'ISS_documental_ou_manual', 'ICMS_documental_ou_manual', 'IPI_documental_ou_manual',
      ]),
      naoIncluidosNesteContrato: Object.freeze([
        'CPP',
        'IBS_CBS_creditos_e_LC214_disponiveis_em_calcularReformaProjetada',
      ]),
    }),
  });
}

function linhaLc214Id(linha, indice) {
  return `${indice}:${String(linha?.chave || `${linha?.tipo || 'linha'}:sem-chave`)}`;
}

function atomoLc214({ linha, linhaId, segmento, fator, origem, alternativa = null }) {
  const valorCentavos = inteiroSeguro(
    segmento?.valorCentavos,
    'RECEITA_SEGMENTO_LC214',
    { permiteNegativo: true }
  );
  return Object.freeze({
    linhaId,
    tipo: linha?.tipo || null,
    codigo: linha?.codigo || null,
    valorMesCentavos: valorCentavos,
    fator: fator == null ? null : Number(fator),
    origem,
    estado: alternativa?.estado || segmento?.estado || null,
    artigo: alternativa?.artigo || segmento?.artigo || null,
    camada: alternativa?.camada || segmento?.camada || null,
    rotulo: alternativa?.rotulo || segmento?.rotulo || null,
    origens: Object.freeze([...(alternativa?.origens || segmento?.origens || [])]),
    condicoesJuridicas: Object.freeze([...(alternativa?.condicoesJuridicas || segmento?.condicoesJuridicas || [])]),
  });
}

function segmentosFixosDaLinha(linha, linhaId, modoCondicao) {
  return (linha?.segmentosMotor || [])
    .filter((segmento) => segmento?.fator != null)
    .map((segmento) => {
      const fator = segmento.cenarioCondicional
        ? segmento[modoCondicao === 'com_condicao' ? 'fatorComCondicao' : 'fatorSemCondicao']
        : segmento.fator;
      return atomoLc214({ linha, linhaId, segmento, fator,
        origem: segmento.cenarioCondicional ? modoCondicao : 'motor_v3' });
    });
}

function completarConservacaoLinha(linha, linhaId, atomos) {
  const valorLinha = inteiroSeguro(linha?.valorCentavos, 'RECEITA_LINHA_LC214', {
    permiteNegativo: true,
  });
  const soma = atomos.reduce((total, atomo) => total + atomo.valorMesCentavos, 0);
  if (soma === valorLinha) return atomos;
  return [...atomos, Object.freeze({
    linhaId,
    tipo: linha?.tipo || null,
    codigo: linha?.codigo || null,
    valorMesCentavos: valorLinha - soma,
    fator: null,
    origem: 'residual_sem_fator_motor_v3',
    estado: 'pendente',
    artigo: null,
    camada: null,
    rotulo: null,
    origens: Object.freeze([]),
    condicoesJuridicas: Object.freeze([]),
  })];
}

function variantesLc214DaLinha(linha, indice, modoCondicao) {
  const linhaId = linhaLc214Id(linha, indice);
  const fixos = segmentosFixosDaLinha(linha, linhaId, modoCondicao);
  const alternativas = (linha?.cenariosMotor || []).filter((item) => item?.fator != null);
  const valorLinha = inteiroSeguro(linha?.valorCentavos, 'RECEITA_LINHA_LC214', {
    permiteNegativo: true,
  });
  const totalFixo = fixos.reduce((soma, item) => soma + item.valorMesCentavos, 0);

  if (alternativas.length && totalFixo !== valorLinha) {
    return alternativas.map((alternativa, alternativaIndice) => ({
      id: `linha${indice + 1}_tese${alternativaIndice + 1}`,
      escolha: Object.freeze({
        tipo: 'tese_juridica_lc214',
        artigo: alternativa.artigo || null,
        camada: alternativa.camada || null,
        rotulo: alternativa.rotulo || null,
        fator: Number(alternativa.fator),
      }),
      atomos: completarConservacaoLinha(linha, linhaId, [...fixos,
        atomoLc214({ linha, linhaId, segmento: alternativa, fator: alternativa.fator,
          origem: 'cenario_motor_v3', alternativa })]),
    }));
  }

  const indefinidos = (linha?.segmentosMotor || [])
    .filter((segmento) => segmento?.fator == null)
    .map((segmento) => atomoLc214({ linha, linhaId, segmento, fator: null,
      origem: 'motor_v3_sem_fator' }));
  return [{
    id: `linha${indice + 1}_unica`,
    escolha: null,
    atomos: completarConservacaoLinha(linha, linhaId, [...fixos, ...indefinidos]),
  }];
}

function produtoCartesiano(grupos) {
  return grupos.reduce((combinacoes, grupo) => combinacoes.flatMap((anteriores) =>
    grupo.map((item) => [...anteriores, item])), [[]]);
}

/**
 * Converte a saída jurídica já processada pelo Motor V3 em caminhos alternativos.
 * Não interpreta atividade nem concede redutor: apenas preserva fatores, condições
 * e teses que já chegaram em `emissaoMesAtividade`.
 */
function montarCenariosLc214(pacote) {
  const emissao = pacote?.fiscal?.emissaoMesAtividade;
  const linhas = emissao?.linhas || [];
  if (!Array.isArray(linhas) || !linhas.length) return Object.freeze([]);
  const totalDocumentalCentavos = inteiroSeguro(
    emissao.totalDocumentalCentavos,
    'TOTAL_DOCUMENTAL_LC214',
    { permiteNegativo: true }
  );
  const temCondicional = linhas.some((linha) =>
    (linha.segmentosMotor || []).some((segmento) => segmento.cenarioCondicional));
  const modos = temCondicional ? ['com_condicao', 'sem_condicao'] : ['unico'];
  const cenarios = [];

  for (const modo of modos) {
    const variantesPorLinha = linhas.map((linha, indice) =>
      variantesLc214DaLinha(linha, indice, modo));
    for (const combinacao of produtoCartesiano(variantesPorLinha)) {
      const atomos = combinacao.flatMap((item) => item.atomos);
      const soma = atomos.reduce((total, atomo) => total + atomo.valorMesCentavos, 0);
      if (soma !== totalDocumentalCentavos) {
        throw new Error(`REFORMA_LP_CALCULADORA_LC214_NAO_CONSERVA_RECEITA: ${soma} != ${totalDocumentalCentavos}`);
      }
      const escolhas = combinacao.map((item) => item.escolha).filter(Boolean);
      const sufixoTeses = combinacao.filter((item) => item.escolha).map((item) => item.id).join('_');
      const id = ['lc214', modo, sufixoTeses].filter(Boolean).join('_');
      cenarios.push(Object.freeze({
        id,
        modoCondicao: modo === 'unico' ? null : modo,
        status: atomos.some((atomo) => atomo.fator == null) ? 'pendente_fator' : 'calculavel',
        receitaMesCentavos: totalDocumentalCentavos,
        escolhasJuridicas: Object.freeze(escolhas.map(Object.freeze)),
        atomos: Object.freeze(atomos),
      }));
    }
  }
  return Object.freeze(cenarios);
}

function cronogramaReforma(parametros, ano) {
  const politica = resolverParametros(parametros);
  const linha = politica.reformaConsumo?.cronograma?.find((item) => item.ano === ano);
  if (!linha) throw new Error(`REFORMA_LP_CALCULADORA_CRONOGRAMA_AUSENTE_${ano}`);
  inteiroSeguro(linha.cbs_bp, `CBS_${ano}`);
  inteiroSeguro(linha.ibs_bp, `IBS_${ano}`);
  return linha;
}

function reaisParaCentavos(valor, campo) {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero < 0) {
    throw new Error(`REFORMA_LP_CALCULADORA_${campo}_INVALIDO`);
  }
  const centavos = Math.round(numero * 100);
  return inteiroSeguro(centavos, campo);
}

function cenariosCreditoAno(creditoCompras, ano, debitoCentavos) {
  inteiroSeguro(debitoCentavos, 'DEBITO_IBS_CBS');
  const cenarios = [{ id: 'sem_credito', creditoDisponivelCentavos: 0 }];
  for (const id of ['conservador', 'provavel', 'potencial']) {
    const valor = creditoCompras?.cenariosCredito?.[id]?.creditoPorAno?.[ano];
    if (valor == null) continue;
    cenarios.push({ id, creditoDisponivelCentavos: reaisParaCentavos(valor,
      `CREDITO_${id.toUpperCase()}_${ano}`) });
  }
  return Object.freeze(cenarios.map((cenario) => {
    const creditoAplicadoCentavos = Math.min(cenario.creditoDisponivelCentavos, debitoCentavos);
    return Object.freeze({
      ...cenario,
      creditoAplicadoCentavos,
      saldoCredorCentavos: cenario.creditoDisponivelCentavos - creditoAplicadoCentavos,
      valorLiquidoCentavos: debitoCentavos - creditoAplicadoCentavos,
    });
  }));
}

function valorMensalTributo(tributo, mesesPeriodo) {
  if (!tributo || tributo.origemEfetiva === 'ausente') return 0;
  const periodo = Number(tributo.valorCentavos) || 0;
  if (periodo <= 0) return 0;
  return Math.round(periodo / Math.max(1, Number(mesesPeriodo) || 1));
}

/**
 * Fator remanescente da base LP_TRIBUTOS_V1. ISS/ICMS seguem o cronograma
 * 100% até 2028, 90–60% até 2032 e zero em 2033. IPI não tem fade automático.
 */
function fatorRemanescenteBp(tributoId, ano) {
  if (tributoId === 'ipi') return 10000;
  const regra = (REGRAS_TRIBUTOS_LP.regras || []).find((item) => item.id === tributoId);
  const mapa = regra?.transicao_reforma?.fatores_remanescentes_bp;
  const fator = mapa?.[ano] ?? mapa?.[String(ano)];
  return Number.isInteger(fator) ? fator : 10000;
}

/**
 * Sobra mensal da Reforma no Lucro Presumido: IRPJ/CSLL permanecem;
 * ISS/ICMS aplicam o fator do ano; IPI, se existir, permanece integral.
 * Não usa a sobra do DAS (Simples/Híbrido).
 */
function calcularSobraTransicaoAno({ situacaoAtualCalculo, ano } = {}) {
  inteiroSeguro(ano, 'ANO_SOBRA_TRANSICAO');
  const mesesPeriodo = Number(situacaoAtualCalculo?.mesesPeriodo) || 3;
  const t = situacaoAtualCalculo?.tributos || {};
  const fatoresRemanescentesBp = Object.freeze({
    iss: fatorRemanescenteBp('iss', ano),
    icms: fatorRemanescenteBp('icms', ano),
    ipi: fatorRemanescenteBp('ipi', ano),
  });
  const irpjCsllMesCentavos = valorMensalTributo(t.irpj, mesesPeriodo)
    + valorMensalTributo(t.adicionalIrpj, mesesPeriodo)
    + valorMensalTributo(t.csll, mesesPeriodo);
  const issMesCentavos = aplicarPontosBase(
    valorMensalTributo(t.iss, mesesPeriodo), fatoresRemanescentesBp.iss
  );
  const icmsMesCentavos = aplicarPontosBase(
    valorMensalTributo(t.icms, mesesPeriodo), fatoresRemanescentesBp.icms
  );
  const ipiMesCentavos = aplicarPontosBase(
    valorMensalTributo(t.ipi, mesesPeriodo), fatoresRemanescentesBp.ipi
  );
  const totalMesCentavos = irpjCsllMesCentavos + issMesCentavos + icmsMesCentavos
    + ipiMesCentavos;
  const anual = (valor) => inteiroSeguro(valor * 12, 'SOBRA_TRANSICAO_ANO', { permiteNegativo: true });
  return Object.freeze({
    schema: 'lucro_presumido_sobra_transicao_ano_v1',
    ano,
    mesesPeriodo,
    fatoresRemanescentesBp,
    valorMesCentavos: Object.freeze({
      irpjCsll: irpjCsllMesCentavos,
      iss: issMesCentavos,
      icms: icmsMesCentavos,
      ipi: ipiMesCentavos,
      total: totalMesCentavos,
    }),
    valorAnoCentavos: Object.freeze({
      irpjCsll: anual(irpjCsllMesCentavos),
      iss: anual(issMesCentavos),
      icms: anual(icmsMesCentavos),
      ipi: anual(ipiMesCentavos),
      total: anual(totalMesCentavos),
    }),
  });
}

function calcularIbsCbsAno({ cenarioLc214, ano, creditoCompras, parametros = PARAMETROS_PADRAO,
  situacaoAtualCalculo = null }) {
  const regraAno = cronogramaReforma(parametros, ano);
  const calculaveis = cenarioLc214.atomos.filter((atomo) => atomo.fator != null);
  const pendentes = cenarioLc214.atomos.filter((atomo) => atomo.fator == null);
  const atomos = calculaveis.map((atomo) => {
    const receitaAnoCentavos = atomo.valorMesCentavos * 12;
    return Object.freeze({
      ...atomo,
      receitaAnoCentavos,
      cbsCentavos: aplicarPontosBaseComFator(receitaAnoCentavos, regraAno.cbs_bp, atomo.fator),
      ibsCentavos: aplicarPontosBaseComFator(receitaAnoCentavos, regraAno.ibs_bp, atomo.fator),
      aliquotaEfetivaCbsBp: regraAno.cbs_bp * atomo.fator,
      aliquotaEfetivaIbsBp: regraAno.ibs_bp * atomo.fator,
    });
  });
  const cbsCentavos = atomos.reduce((soma, atomo) => soma + atomo.cbsCentavos, 0);
  const ibsCentavos = atomos.reduce((soma, atomo) => soma + atomo.ibsCentavos, 0);
  const debitoBrutoCentavos = Math.max(0, cbsCentavos + ibsCentavos);
  const basePendenteCentavos = pendentes.reduce((soma, atomo) =>
    soma + atomo.valorMesCentavos * 12, 0);
  return Object.freeze({
    ano,
    fase: regraAno.fase,
    natureza: regraAno.calcular_custo ? 'custo_projetado' : 'teste_informativo',
    entraNoCusto: Boolean(regraAno.calcular_custo),
    status: pendentes.length ? 'parcial_pendente_fator' : 'calculavel',
    aliquotasNominaisBp: Object.freeze({ cbs: regraAno.cbs_bp, ibs: regraAno.ibs_bp }),
    receitaAnoCentavos: cenarioLc214.receitaMesCentavos * 12,
    basePendenteCentavos,
    atomos: Object.freeze(atomos),
    cbsCentavos,
    ibsCentavos,
    debitoBrutoCentavos,
    cenariosCredito: cenariosCreditoAno(creditoCompras, ano, debitoBrutoCentavos),
    sobraTransicao: calcularSobraTransicaoAno({ situacaoAtualCalculo, ano }),
  });
}

function calcularReformaProjetada({
  pacote, classificacao, parametros = PARAMETROS_PADRAO, anos = null, tributosManuais = null,
} = {}) {
  if (!pacote || pacote.tipo !== 'pacote_completo_documento_v3') {
    throw new Error('REFORMA_LP_CALCULADORA_PACOTE_ORGANIZADOR_INVALIDO');
  }
  const situacaoAtual = calcularSituacaoAtualProjetada({
    classificacao, pacote, parametros, tributosManuais,
  });
  const cenariosLc214 = montarCenariosLc214(pacote);
  const anosCronograma = resolverParametros(parametros).reformaConsumo?.cronograma
    ?.map((item) => item.ano) || [];
  const anosSelecionados = anos == null ? anosCronograma : anos;
  if (!Array.isArray(anosSelecionados) || !anosSelecionados.length
    || anosSelecionados.some((ano) => !Number.isInteger(ano))) {
    throw new Error('REFORMA_LP_CALCULADORA_ANOS_INVALIDOS');
  }
  const combinacoes = situacaoAtual.cenarios.flatMap((cenarioLp) =>
    cenariosLc214.map((cenarioLc214) => Object.freeze({
      id: `${cenarioLp.id}|${cenarioLc214.id}`,
      status: cenarioLp.status === 'calculavel' && cenarioLc214.status === 'calculavel'
        ? 'calculavel' : 'pendente',
      cenarioPresuncaoLp: cenarioLp.id,
      cenarioLc214: cenarioLc214.id,
      situacaoAtual: cenarioLp.calculo || null,
      reformaConsumo: Object.freeze(anosSelecionados.map((ano) => calcularIbsCbsAno({
        cenarioLc214,
        ano,
        creditoCompras: pacote.reforma.creditoCompras,
        parametros,
        situacaoAtualCalculo: cenarioLp.calculo || null,
      }))),
    })));
  return Object.freeze({
    schema: 'lucro_presumido_reforma_projetada_v1',
    versaoCalculadora: VERSAO,
    parametros: Object.freeze({ schema: parametros.schema, versao: parametros.versao }),
    situacaoAtual,
    cenariosLc214,
    combinacoes: Object.freeze(combinacoes),
    escopo: Object.freeze({
      inclui: Object.freeze([
        'situacao_atual_federal', 'tributos_documentais_atuais',
        'CBS', 'IBS', 'creditos_potenciais',
        'transicao_de_ISS_ICMS_IPI_na_projecao_anual',
      ]),
      naoFormaTotalFinal: true,
      pendentes: Object.freeze([
        'CPP',
      ]),
    }),
  });
}

module.exports = {
  VERSAO,
  PARAMETROS_PADRAO,
  resolverParametros,
  aplicarPontosBase,
  aplicarPontosBaseComFator,
  calcularTributosFederaisAtuais,
  extrairTributosDocumentais,
  resolverTributosComplementares,
  adicionarTributosDocumentais,
  calcularSituacaoAtualProjetada,
  montarCenariosLc214,
  cenariosCreditoAno,
  calcularIbsCbsAno,
  fatorRemanescenteBp,
  calcularSobraTransicaoAno,
  calcularReformaProjetada,
  selecoesDaClassificacao,
  aplicarModificadorPorTributo,
  adicionarCenarioIrpj16,
};
