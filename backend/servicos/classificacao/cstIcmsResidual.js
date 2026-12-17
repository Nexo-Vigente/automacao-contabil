/**
 * CST ICMS residual — Ajuste SINIEF Tabela B (tributação ICMS).
 * https://www.confaz.fazenda.gov.br/legislacao/ajustes/2023/ajuste-sinief-39-23
 *
 * Código `00` — “Tributada integralmente”: operações tributadas integralmente,
 * quando não há ST, redução, isenção ou outro enquadramento específico.
 *
 * No cadastro (saída interna padrão), depois de esgotar ST / art. 39 / demais
 * benefícios ingeridos, `00` é o residual da tabela — não é chute de alíquota.
 */

const FONTE = 'ajuste_sinief_tabela_b_00';
const URL =
  'https://www.confaz.fazenda.gov.br/legislacao/ajustes/2023/ajuste-sinief-39-23';

function residualTributadaIntegral() {
  return {
    cstIcms: '00',
    fonte: FONTE,
    alerta: `${FONTE}: tributada integralmente (residual; sem ST/benefício específico)`,
  };
}

module.exports = { FONTE, URL, residualTributadaIntegral };
