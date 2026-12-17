const { SPED_REF } = require('../sped-referencial.constants');
const { exigirDataIso } = require('../data-contabil');

function centavos(valor, campo = 'Valor') {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) throw new TypeError(`${campo} inválido.`);
  return Math.round((numero + Number.EPSILON) * 100);
}

function moeda(valorCentavos) {
  return Number(valorCentavos || 0) / 100;
}

function competenciaValida(valor) {
  const competencia = String(valor || '');
  if (!/^\d{6}$/.test(competencia)) throw new Error('Competência inválida.');
  const mes = Number(competencia.slice(4));
  if (mes < 1 || mes > 12) throw new Error('Competência inválida.');
  return competencia;
}

function competenciaDaData(valor) {
  const iso = exigirDataIso(valor, 'Data de início da depreciação');
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}`;
}

function distanciaMeses(inicio, fim) {
  return (Number(fim.slice(0, 4)) - Number(inicio.slice(0, 4))) * 12
    + Number(fim.slice(4, 6)) - Number(inicio.slice(4, 6));
}

function normalizarAtivo(ativo = {}) {
  const custo = centavos(
    ativo.valorAquisicao ?? ativo.valor_aquisicao ?? ativo.custo,
    'Valor de aquisição',
  );
  const residual = centavos(ativo.valorResidual ?? ativo.valor_residual ?? 0, 'Valor residual');
  const vidaUtilMeses = Number(ativo.vidaUtilMeses ?? ativo.vida_util_meses);
  const inicio = competenciaDaData(
    ativo.dataInicioDepreciacao
      ?? ativo.data_inicio_depreciacao
      ?? ativo.data_disponivel_uso
      ?? ativo.dataDisponivel
      ?? ativo.data_disponivel
      ?? ativo.dataAquisicao
      ?? ativo.data_aquisicao,
  );
  const acumulada = centavos(
    ativo.depreciacaoAcumulada ?? ativo.depreciacao_acumulada ?? 0,
    'Depreciação acumulada',
  );

  if (custo <= 0) throw new Error('Valor de aquisição deve ser positivo.');
  if (residual < 0 || residual >= custo) {
    throw new Error('Valor residual deve ser não negativo e menor que o valor de aquisição.');
  }
  if (!Number.isInteger(vidaUtilMeses) || vidaUtilMeses <= 0) {
    throw new Error('Vida útil em meses deve ser um inteiro positivo.');
  }

  return {
    id: ativo.id ?? ativo.ativoId ?? ativo.ativo_id ?? null,
    custo,
    residual,
    vidaUtilMeses,
    inicio,
    acumulada,
  };
}

/**
 * Depreciação linear por competência. O cálculo usa centavos e ajusta a última
 * quota para nunca ultrapassar custo menos residual.
 */
function calcularDepreciacaoMensal(ativo, competencia) {
  const dados = normalizarAtivo(ativo);
  const comp = competenciaValida(competencia);
  const indiceMes = distanciaMeses(dados.inicio, comp);
  const base = dados.custo - dados.residual;
  const quotaPadrao = Math.floor(base / dados.vidaUtilMeses);
  const resto = base % dados.vidaUtilMeses;
  const dentroDaVidaUtil = indiceMes >= 0 && indiceMes < dados.vidaUtilMeses;
  const quotaTeorica = dentroDaVidaUtil
    ? quotaPadrao + (indiceMes < resto ? 1 : 0)
    : 0;
  const saldoAntes = Math.max(0, base - dados.acumulada);
  const valor = Math.min(quotaTeorica, saldoAntes);

  return {
    ativoId: dados.id,
    competencia: comp,
    metodo: 'linear',
    valorAquisicao: moeda(dados.custo),
    valorResidual: moeda(dados.residual),
    baseDepreciavel: moeda(base),
    vidaUtilMeses: dados.vidaUtilMeses,
    mesDaVidaUtil: indiceMes >= 0 ? indiceMes + 1 : 0,
    valor: moeda(valor),
    depreciacaoAcumuladaAntes: moeda(dados.acumulada),
    depreciacaoAcumuladaDepois: moeda(dados.acumulada + valor),
    valorContabilLiquido: moeda(dados.custo - dados.acumulada - valor),
    encerrada: saldoAntes === 0 || indiceMes >= dados.vidaUtilMeses - 1,
    elegivel: dentroDaVidaUtil && valor > 0,
  };
}

function prepararPartidaDepreciacao(calculo, {
  contaDespesaId,
  contaDepreciacaoAcumuladaId,
  data,
} = {}) {
  if (!calculo?.elegivel || !(Number(calculo.valor) > 0)) return null;
  if (!contaDespesaId || !contaDepreciacaoAcumuladaId) {
    throw new Error('Contas de despesa e depreciação acumulada são obrigatórias.');
  }
  const comp = competenciaValida(calculo.competencia);
  const valor = moeda(centavos(calculo.valor));
  return {
    data: data || `${comp.slice(0, 4)}-${comp.slice(4, 6)}-01`,
    competencia: comp,
    historico: `Depreciação linear mensal do imobilizado ${calculo.ativoId ?? ''} — ${comp.slice(4)}/${comp.slice(0, 4)}`.trim(),
    documento: `DEPREC-${calculo.ativoId ?? 'ATIVO'}-${comp}`,
    origem: 'depreciacao_imobilizado',
    origemId: `${calculo.ativoId ?? 'ativo'}:${comp}`,
    contasReferencia: {
      despesa: SPED_REF.DESP_DEPRECIACAO,
      depreciacaoAcumulada: SPED_REF.DEPREC_ACUMULADA,
    },
    partidas: [
      { contaId: contaDespesaId, debito: valor, credito: 0 },
      { contaId: contaDepreciacaoAcumuladaId, debito: 0, credito: valor },
    ],
  };
}

module.exports = {
  calcularDepreciacaoMensal,
  prepararPartidaDepreciacao,
  normalizarAtivo,
};
