/**
 * Tabelas Simples Nacional (Resolução CGSN 140/2018).
 * Faixas de RBT12, alíquota nominal e parcela a deduzir por anexo.
 */
const TABELAS_SIMPLES = {
  anexo_I: [
    { faixa: 1, RBT12_de: 0, RBT12_ate: 180000, aliquota_nominal: 0.04, parcela_a_deduzir: 0 },
    { faixa: 2, RBT12_de: 180000.01, RBT12_ate: 360000, aliquota_nominal: 0.073, parcela_a_deduzir: 5940 },
    { faixa: 3, RBT12_de: 360000.01, RBT12_ate: 720000, aliquota_nominal: 0.095, parcela_a_deduzir: 13860 },
    { faixa: 4, RBT12_de: 720000.01, RBT12_ate: 1800000, aliquota_nominal: 0.107, parcela_a_deduzir: 22500 },
    { faixa: 5, RBT12_de: 1800000.01, RBT12_ate: 3600000, aliquota_nominal: 0.143, parcela_a_deduzir: 87300 },
    { faixa: 6, RBT12_de: 3600000.01, RBT12_ate: 4800000, aliquota_nominal: 0.19, parcela_a_deduzir: 378000 },
  ],
  anexo_II: [
    { faixa: 1, RBT12_de: 0, RBT12_ate: 180000, aliquota_nominal: 0.045, parcela_a_deduzir: 0 },
    { faixa: 2, RBT12_de: 180000.01, RBT12_ate: 360000, aliquota_nominal: 0.078, parcela_a_deduzir: 5940 },
    { faixa: 3, RBT12_de: 360000.01, RBT12_ate: 720000, aliquota_nominal: 0.1, parcela_a_deduzir: 13860 },
    { faixa: 4, RBT12_de: 720000.01, RBT12_ate: 1800000, aliquota_nominal: 0.112, parcela_a_deduzir: 22500 },
    { faixa: 5, RBT12_de: 1800000.01, RBT12_ate: 3600000, aliquota_nominal: 0.147, parcela_a_deduzir: 85500 },
    { faixa: 6, RBT12_de: 3600000.01, RBT12_ate: 4800000, aliquota_nominal: 0.3, parcela_a_deduzir: 720000 },
  ],
  anexo_III: [
    { faixa: 1, RBT12_de: 0, RBT12_ate: 180000, aliquota_nominal: 0.06, parcela_a_deduzir: 0 },
    { faixa: 2, RBT12_de: 180000.01, RBT12_ate: 360000, aliquota_nominal: 0.112, parcela_a_deduzir: 9360 },
    { faixa: 3, RBT12_de: 360000.01, RBT12_ate: 720000, aliquota_nominal: 0.135, parcela_a_deduzir: 17640 },
    { faixa: 4, RBT12_de: 720000.01, RBT12_ate: 1800000, aliquota_nominal: 0.16, parcela_a_deduzir: 35640 },
    { faixa: 5, RBT12_de: 1800000.01, RBT12_ate: 3600000, aliquota_nominal: 0.21, parcela_a_deduzir: 125640 },
    { faixa: 6, RBT12_de: 3600000.01, RBT12_ate: 4800000, aliquota_nominal: 0.33, parcela_a_deduzir: 648000 },
  ],
  anexo_IV: [
    { faixa: 1, RBT12_de: 0, RBT12_ate: 180000, aliquota_nominal: 0.045, parcela_a_deduzir: 0 },
    { faixa: 2, RBT12_de: 180000.01, RBT12_ate: 360000, aliquota_nominal: 0.09, parcela_a_deduzir: 8100 },
    { faixa: 3, RBT12_de: 360000.01, RBT12_ate: 720000, aliquota_nominal: 0.102, parcela_a_deduzir: 12420 },
    { faixa: 4, RBT12_de: 720000.01, RBT12_ate: 1800000, aliquota_nominal: 0.14, parcela_a_deduzir: 39780 },
    { faixa: 5, RBT12_de: 1800000.01, RBT12_ate: 3600000, aliquota_nominal: 0.22, parcela_a_deduzir: 183780 },
    { faixa: 6, RBT12_de: 3600000.01, RBT12_ate: 4800000, aliquota_nominal: 0.33, parcela_a_deduzir: 828000 },
  ],
  anexo_V: [
    { faixa: 1, RBT12_de: 0, RBT12_ate: 180000, aliquota_nominal: 0.155, parcela_a_deduzir: 0 },
    { faixa: 2, RBT12_de: 180000.01, RBT12_ate: 360000, aliquota_nominal: 0.18, parcela_a_deduzir: 4500 },
    { faixa: 3, RBT12_de: 360000.01, RBT12_ate: 720000, aliquota_nominal: 0.195, parcela_a_deduzir: 9900 },
    { faixa: 4, RBT12_de: 720000.01, RBT12_ate: 1800000, aliquota_nominal: 0.205, parcela_a_deduzir: 17100 },
    { faixa: 5, RBT12_de: 1800000.01, RBT12_ate: 3600000, aliquota_nominal: 0.23, parcela_a_deduzir: 62100 },
    { faixa: 6, RBT12_de: 3600000.01, RBT12_ate: 4800000, aliquota_nominal: 0.305, parcela_a_deduzir: 540000 },
  ],
};

module.exports = { TABELAS_SIMPLES };
