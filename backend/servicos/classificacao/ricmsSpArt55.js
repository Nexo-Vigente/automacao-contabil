/**
 * RICMS/SP Anexo II art. 55 — redução de BC (carga 7%) em saída interna
 * de lâmpada/luminária/refletor/fita/painel LED pelo fabricante.
 *
 * Fonte: https://legislacao.fazenda.sp.gov.br/Paginas/an2art055.aspx
 * cBenef: SP020550
 *
 * NCMs taxativos + palavra “led” na descrição (NCM 85437099/9405… são largos).
 */

const CBENEF = 'SP020550';
const CST = '20';
const FONTE = 'ricms_sp_anexo_ii_art55';
const URL =
  'https://legislacao.fazenda.sp.gov.br/Paginas/an2art055.aspx';

const NCMS = new Set([
  '85437099', // lâmpada LED
  '94054090', // luminária / fita LED
  '94051099', // luminária LED
  '94051093', // refletor LED
  '85312000', // painel LED
]);

function ncmEnquadra(ncm, descricao) {
  const n = String(ncm || '').replace(/\D/g, '').slice(0, 8);
  if (!NCMS.has(n)) return false;
  const d = String(descricao || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\bled\b/.test(d);
}

/**
 * @param {{ ncm: string, descricao?: string, uf: string, atividade: string, isSt: boolean }} p
 */
function resolverArt55({ ncm, descricao, uf, atividade, isSt }) {
  if (String(uf || '').toUpperCase() !== 'SP') return null;
  if (isSt) return null;
  if (atividade !== 'industria') return null;
  if (!ncmEnquadra(ncm, descricao)) return null;

  return {
    cstIcms: CST,
    cBenef: CBENEF,
    fonte: FONTE,
    alerta:
      `${FONTE} cBenef=${CBENEF} (LED — saída interna fabricante; não CF)`,
  };
}

module.exports = {
  CBENEF, CST, FONTE, URL, NCMS, ncmEnquadra, resolverArt55,
};
