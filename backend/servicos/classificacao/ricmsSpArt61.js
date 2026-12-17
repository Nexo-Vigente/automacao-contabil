/**
 * RICMS/SP Anexo II art. 61 — redução de BC em saídas internas de
 * suco de laranja (posição 2009.1) por fabricante ou atacadista.
 *
 * Fonte oficial:
 * https://legislacao.fazenda.sp.gov.br/Paginas/an2art061.aspx
 * cBenef SEFAZ-SP: SP020610 (CST 20/70).
 *
 * O art. 39 exclui expressamente 20091 (inciso XIII) — este artigo cobre
 * esse recorte. Ordem no motor: tentar art. 61 antes do art. 39.
 */

const CBENEF = 'SP020610';
const CST = '20';
const FONTE = 'ricms_sp_anexo_ii_art61';
const URL =
  'https://legislacao.fazenda.sp.gov.br/Paginas/an2art061.aspx';

function ncmEnquadra(ncm) {
  const n = String(ncm || '').replace(/\D/g, '').slice(0, 8);
  if (n.length !== 8) return false;
  return n.startsWith('20091');
}

/**
 * @param {{ ncm: string, uf: string, atividade: string, isSt: boolean }} p
 * @returns {null|{ cstIcms: string, cBenef: string, fonte: string, alerta: string }}
 */
function resolverArt61({ ncm, uf, atividade, isSt }) {
  if (String(uf || '').toUpperCase() !== 'SP') return null;
  if (isSt) return null;
  if (atividade !== 'industria' && atividade !== 'atacado') return null;
  if (!ncmEnquadra(ncm)) return null;

  return {
    cstIcms: CST,
    cBenef: CBENEF,
    fonte: FONTE,
    alerta:
      `${FONTE} cBenef=${CBENEF} (suco de laranja 2009.1 — saída interna`
      + ' fabricante/atacadista)',
  };
}

module.exports = {
  CBENEF,
  CST,
  FONTE,
  URL,
  ncmEnquadra,
  resolverArt61,
};
