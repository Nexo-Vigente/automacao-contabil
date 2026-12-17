/**
 * Memória de cálculo PGDAS — RBT12, faixa e tabela do Simples Nacional.
 */
const { TABELAS_SIMPLES } = require('./tabelasSimplesNacional');

const FATOR_R_IDS = new Set([10, 11, 12, 29]);
const ANEXO_IV_IDS = new Set([16, 17, 18, 22, 23, 24, 31, 33]);
const ANEXO_I_IDS = new Set([1, 2, 3, 7, 8, 34, 35, 38, 40, 41, 42, 43]);
const ANEXO_II_IDS = new Set([4, 5, 6, 36, 37, 39]);

function num(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

function competenciasRbt12(periodoApuracao) {
  const pa = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (pa.length !== 6) return [];
  const y = Number(pa.slice(0, 4));
  const m = Number(pa.slice(4, 6));
  const meses = [];
  for (let i = 12; i >= 1; i -= 1) {
    let mm = m - i;
    let yy = y;
    while (mm <= 0) {
      mm += 12;
      yy -= 1;
    }
    meses.push(`${yy}${String(mm).padStart(2, '0')}`);
  }
  return meses;
}

function mesesAtividadeAtePa(dataInicioAtividade, periodoApuracao) {
  if (!dataInicioAtividade) return null;
  const d = new Date(dataInicioAtividade);
  if (Number.isNaN(d.getTime())) return null;
  const paY = Number(String(periodoApuracao).slice(0, 4));
  const paM = Number(String(periodoApuracao).slice(4, 6));
  const diff = (paY - d.getFullYear()) * 12 + (paM - (d.getMonth() + 1)) + 1;
  return diff > 0 ? diff : null;
}

function resolverAnexoAtividade(idAtividade) {
  const id = Number(idAtividade);
  if (FATOR_R_IDS.has(id)) return { anexo: 'V', temFatorR: true };
  if (ANEXO_IV_IDS.has(id)) return { anexo: 'IV', temFatorR: false };
  if (ANEXO_II_IDS.has(id)) return { anexo: 'II', temFatorR: false };
  if (ANEXO_I_IDS.has(id)) return { anexo: 'I', temFatorR: false };
  return { anexo: 'III', temFatorR: false };
}

function calcAliquotaEfetiva(rbt12, faixa) {
  if (!faixa || rbt12 <= 0) return faixa?.aliquota_nominal ?? 0;
  return (rbt12 * faixa.aliquota_nominal - faixa.parcela_a_deduzir) / rbt12;
}

function montarLinhasTabela(anexoEfetivo, faixaAtual) {
  const tabela = TABELAS_SIMPLES[`anexo_${anexoEfetivo}`] || [];
  return tabela.map((f) => ({
    faixa: f.faixa,
    rbt12De: f.RBT12_de,
    rbt12Ate: f.RBT12_ate,
    aliquotaNominal: f.aliquota_nominal,
    parcelaADeduzir: f.parcela_a_deduzir,
    enquadrado: f.faixa === faixaAtual,
  }));
}

function extrairRbt12Serpro(dadosParsed) {
  if (!dadosParsed || typeof dadosParsed !== 'object') return null;
  const candidatos = [
    dadosParsed.rbt12,
    dadosParsed.RBT12,
    dadosParsed.receitaBrutaAcumulada,
    dadosParsed.receitaBrutaTotal,
    dadosParsed.declaracao?.rbt12,
    dadosParsed.declaracao?.receitaBrutaAcumulada,
    dadosParsed.memoriaCalculo?.rbt12,
  ];
  for (const v of candidatos) {
    const n = num(v);
    if (n > 0) return n;
  }
  return null;
}

/**
 * @param {object} params
 * @param {string} params.periodoApuracao
 * @param {number} params.receitaPa
 * @param {number} [params.idAtividade]
 * @param {number} [params.folhaSalario]
 * @param {string|null} [params.dataInicioAtividade]
 * @param {Record<string, number>} [params.totaisPorCompetencia] - faturamento 3D por AAAAMM
 * @param {object} [params.dadosSerpro]
 * @param {number} [params.totalDevidoSerpro]
 */
function montarMemoriaCalculo(params) {
  const periodoApuracao = String(params.periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  const receitaPa = num(params.receitaPa);
  const folhaMes = num(params.folhaSalario);
  // Sem atividade escolhida (ex.: painel do ano), o chamador pode informar o
  // Anexo cadastrado da empresa. Atividade explícita sempre prevalece.
  const anexoCadastro = !params.idAtividade && ['I', 'II', 'III', 'IV', 'V'].includes(params.anexo)
    ? { anexo: params.anexo, temFatorR: params.anexo === 'V' }
    : null;
  const { anexo, temFatorR } = anexoCadastro || resolverAnexoAtividade(params.idAtividade);
  const competencias = competenciasRbt12(periodoApuracao);
  const totais = params.totaisPorCompetencia || {};

  let soma12 = 0;
  let mesesComDado = 0;
  competencias.forEach((c) => {
    const v = num(totais[c]);
    if (v > 0) mesesComDado += 1;
    soma12 += v;
  });

  const mesesAtiv = mesesAtividadeAtePa(params.dataInicioAtividade, periodoApuracao);
  const empresaInicio = mesesAtiv != null && mesesAtiv >= 1 && mesesAtiv <= 11;

  let rbt12Efetivo = extrairRbt12Serpro(params.dadosSerpro);
  let rbt12Fonte = rbt12Efetivo != null ? 'serpro' : 'faturamento_3d';
  let rbt12Projetado = false;

  if (rbt12Efetivo == null) {
    if (empresaInicio) {
      rbt12Projetado = true;
      const paComp = periodoApuracao;
      const receitaAcum =
        competencias
          .filter((c) => c <= paComp)
          .reduce((s, c) => s + num(totais[c]), 0) + receitaPa;
      if (mesesAtiv === 1) {
        rbt12Efetivo = receitaPa * 12;
      } else if (mesesAtiv > 1) {
        rbt12Efetivo = (receitaAcum / mesesAtiv) * 12;
      } else {
        rbt12Efetivo = receitaPa * 12;
      }
    } else if (soma12 > 0) {
      rbt12Efetivo = soma12;
    } else if (receitaPa > 0) {
      rbt12Efetivo = receitaPa * 12;
      rbt12Projetado = true;
      rbt12Fonte = 'estimativa_receita_mes';
    } else {
      rbt12Efetivo = 0;
    }
  }

  // FS12 = folha (pró-labore + encargos) dos 12 meses anteriores ao PA.
  // Se veio o FS12 real (soma da folha dos 12 meses informada), essa é a fonte da
  // verdade — igual ao que o Serpro usa. Só na falta dela anualiza a folha do mês.
  let folha12;
  if (params.fs12 != null) {
    folha12 = num(params.fs12);
  } else {
    folha12 = folhaMes * 12;
    if (empresaInicio && mesesAtiv > 1) {
      folha12 = folhaMes > 0 ? (folhaMes * mesesAtiv / mesesAtiv) * 12 : 0;
    }
  }

  let anexoEfetivo = anexo;
  let fatorR = null;
  if (temFatorR && rbt12Efetivo > 0) {
    fatorR = folha12 / rbt12Efetivo;
    if (fatorR >= 0.28) anexoEfetivo = 'III';
  }

  const tabela = TABELAS_SIMPLES[`anexo_${anexoEfetivo}`] || [];
  const faixa =
    tabela.find((f) => rbt12Efetivo >= f.RBT12_de && rbt12Efetivo <= f.RBT12_ate) ||
    tabela[0] ||
    null;

  const aliquotaNominal = faixa?.aliquota_nominal ?? 0;
  const parcelaADeduzir = faixa?.parcela_a_deduzir ?? 0;
  const aliquotaEfetiva = calcAliquotaEfetiva(rbt12Efetivo, faixa);
  const produtoRbt12Aliq = rbt12Efetivo * aliquotaNominal;
  const numeradorAliquota = produtoRbt12Aliq - parcelaADeduzir;
  const totalDevido = num(params.totalDevidoSerpro);
  const aliquotaSobreReceita =
    receitaPa > 0 && totalDevido > 0 ? totalDevido / receitaPa : aliquotaEfetiva;

  const detalheRbt12 = competencias.map((c) => ({
    competencia: c,
    valor: num(totais[c]),
  }));

  return {
    periodoApuracao,
    rbt12: rbt12Efetivo,
    rbt12Fonte,
    rbt12Projetado,
    mesesFaturamento: mesesComDado,
    competenciasRbt12: competencias,
    anexo,
    anexoEfetivo,
    temFatorR,
    fatorR,
    faixa: faixa?.faixa ?? 1,
    rbt12Ate: faixa?.RBT12_ate ?? 180000,
    aliquotaNominal,
    aliquotaEfetiva,
    aliquotaSobreReceita,
    parcelaADeduzir,
    produtoRbt12Aliq,
    numeradorAliquota,
    dasEstimado: receitaPa * aliquotaEfetiva,
    detalheRbt12,
    somaFaturamento12: soma12,
    tabelaFaixas: montarLinhasTabela(anexoEfetivo, faixa?.faixa ?? 1),
    empresaInicio: !!empresaInicio,
    mesesAtividade: mesesAtiv,
  };
}

module.exports = {
  competenciasRbt12,
  resolverAnexoAtividade,
  montarMemoriaCalculo,
};
