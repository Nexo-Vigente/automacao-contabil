/**
 * Cálculo DAS Simples Nacional.
 * Fórmula: aliquota_efetiva = (RBT12 * aliquota_nominal - parcela_a_deduzir) / RBT12
 *         DAS_mes = receita_mes * aliquota_efetiva
 * Fator R: se anexo V e folha/receita >= 28%, usa Anexo III.
 * Resolução CGSN 140/2018: projeção para empresa em início de atividade.
 */
import { TABELAS_SIMPLES } from './tabelasSimplesNacional';

/**
 * @param {Object} params
 * @param {number} params.receitaMes - Receita do mês
 * @param {number} [params.rbt12] - RBT12 manual (empresa com 12+ meses)
 * @param {number} [params.folha12m] - Folha 12 meses manual (empresa com 12+ meses)
 * @param {boolean} [params.empresaInicio] - Empresa em início de atividade
 * @param {number} [params.mesesAtividade] - 1 a 11
 * @param {number} [params.receitaAcumulada] - Receita acumulada até o mês
 * @param {number} [params.folhaAcumulada] - Folha acumulada até o mês
 * @param {string} params.anexo - I, II, III, IV ou V
 * @param {boolean} params.temFatorR
 */
export function calcSimplesNacional({
  receitaMes,
  rbt12 = 0,
  folha12m = 0,
  empresaInicio = false,
  mesesAtividade = 0,
  receitaAcumulada = 0,
  folhaAcumulada = 0,
  anexo,
  temFatorR,
}) {
  if (!anexo) return null;

  const receitaNum = Number(receitaMes);
  if (receitaNum < 0 || isNaN(receitaNum)) return null;

  const tabela = TABELAS_SIMPLES[`anexo_${anexo}`];
  if (!tabela) return null;

  let rbt12Efetivo;
  let folha12Efetivo;

  if (empresaInicio && mesesAtividade >= 1 && mesesAtividade <= 11) {
    // Empresa em início de atividade — projeção (Resolução CGSN 140/2018)
    const recAcum = Number(receitaAcumulada) || 0;
    const folAcum = Number(folhaAcumulada) || 0;

    if (mesesAtividade === 1) {
      rbt12Efetivo = receitaNum * 12;
      folha12Efetivo = folAcum * 12; // folha do 1º mês * 12
    } else {
      rbt12Efetivo = mesesAtividade > 0 ? (recAcum / mesesAtividade) * 12 : 0;
      folha12Efetivo = mesesAtividade > 0 ? (folAcum / mesesAtividade) * 12 : 0;
    }
  } else {
    // Empresa antiga (12+ meses) — valores manuais
    rbt12Efetivo = Number(rbt12) || 0;
    folha12Efetivo = Number(folha12m) || 0;
  }

  if (isNaN(rbt12Efetivo) || rbt12Efetivo < 0) rbt12Efetivo = 0;
  if (isNaN(folha12Efetivo) || folha12Efetivo < 0) folha12Efetivo = 0;

  // Proteção: receita_mes = 0 → DAS = 0
  if (receitaNum === 0) {
    const faixa1 = tabela[0];
    return {
      faixa: faixa1?.faixa ?? 1,
      rbt12Ate: faixa1?.RBT12_ate ?? 180000,
      aliquotaNominal: faixa1?.aliquota_nominal ?? 0,
      aliquotaEfetiva: 0,
      das: 0,
      anexoEfetivo: anexo,
      fatorR: null,
      rbt12Projetado: empresaInicio ? rbt12Efetivo : null,
      rbt12Efetivo,
      folha12Efetivo: null,
      parcelaADeduzir: faixa1?.parcela_a_deduzir ?? 0,
    };
  }

  // Proteção: RBT12 <= 0 — não calcular Fator R, manter anexo, DAS = receita * aliquota faixa 1
  let anexoEfetivo = anexo;
  let fatorR = null;

  if (rbt12Efetivo > 0 && temFatorR && anexo === 'V' && folha12Efetivo >= 0) {
    fatorR = folha12Efetivo / rbt12Efetivo;
    if (fatorR >= 0.28) anexoEfetivo = 'III';
  }

  const tabelaEfetiva = TABELAS_SIMPLES[`anexo_${anexoEfetivo}`];
  if (!tabelaEfetiva) return null;

  const faixa = tabelaEfetiva.find(
    (f) => rbt12Efetivo >= f.RBT12_de && rbt12Efetivo <= f.RBT12_ate
  );
  if (!faixa) return null;

  const aliquotaEfetiva =
    rbt12Efetivo === 0
      ? faixa.aliquota_nominal
      : (rbt12Efetivo * faixa.aliquota_nominal - faixa.parcela_a_deduzir) /
        rbt12Efetivo;
  const das = receitaNum * aliquotaEfetiva;

  return {
    faixa: faixa.faixa,
    rbt12Ate: faixa.RBT12_ate,
    aliquotaNominal: faixa.aliquota_nominal,
    aliquotaEfetiva,
    das,
    anexoEfetivo,
    fatorR:
      temFatorR && anexo === 'V' && rbt12Efetivo > 0 ? folha12Efetivo / rbt12Efetivo : null,
    rbt12Projetado: empresaInicio ? rbt12Efetivo : null,
    rbt12Efetivo,
    folha12Efetivo: temFatorR && anexo === 'V' ? folha12Efetivo : null,
    parcelaADeduzir: faixa.parcela_a_deduzir,
  };
}
