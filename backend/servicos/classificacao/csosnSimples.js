/**
 * CSOSN — Código de Situação da Operação no Simples Nacional.
 *
 * Fonte: Ajuste SINIEF 39/23, Anexo III-A (Convênio s/nº 1970), CONFAZ.
 * https://www.confaz.fazenda.gov.br/legislacao/ajustes/2023/ajuste-sinief-39-23
 *
 * Interpretação no cadastro (saída interna padrão):
 *  · Sem ST → `102` (residual sem permissão de crédito).
 *  · Com ST + indústria → `202` (cobrança de ST / típico fabricante substituto).
 *  · Com ST + varejo → `500` (substituído — ICMS já cobrado na cadeia).
 *  · Com ST + atacado/outros → vazio (`csosn_st_papel_incerto`): atacado pode
 *    ser substituto ou substituído conforme o produto/convênio.
 */

const FONTE = 'ajuste_sinief_39_23_anexo_iii_a';
const URL =
  'https://www.confaz.fazenda.gov.br/legislacao/ajustes/2023/ajuste-sinief-39-23';

/**
 * @param {{ isSt: boolean, atividade: string }} p
 * @returns {{ csosn: string, motivo: string, alerta: string }}
 */
function resolverCsosn({ isSt, atividade }) {
  if (!isSt) {
    return {
      csosn: '102',
      motivo: '',
      alerta: `${FONTE} CSOSN=102 (sem permissão de crédito; residual da tabela)`,
    };
  }
  if (atividade === 'industria') {
    return {
      csosn: '202',
      motivo: '',
      alerta: `${FONTE} CSOSN=202 (indústria + ST: cobrança sem permissão de crédito)`,
    };
  }
  if (atividade === 'varejo') {
    return {
      csosn: '500',
      motivo: '',
      alerta: `${FONTE} CSOSN=500 (varejo + ST: substituído / cobrado anteriormente)`,
    };
  }
  return {
    csosn: '',
    motivo: 'csosn_st_papel_incerto',
    alerta:
      `${FONTE}: ST em atacado/outros — 201/202 (substituto) ou 500 (substituído);`
      + ' motor não escolhe o papel',
  };
}

module.exports = { FONTE, URL, resolverCsosn };
