/**
 * RICMS/SP Anexo II art. 33 — redução de BC (carga 12%) em saída interna
 * de vinho/mosto/vermut pelo estabelecimento fabricante.
 *
 * Fonte: https://legislacao.fazenda.sp.gov.br/Paginas/an2art033.aspx
 * cBenef: SP020330
 *
 * Cadastro assume saída interna B2B (não CF / não destinatário Simples).
 */

const CBENEF = 'SP020330';
const CST = '20';
const FONTE = 'ricms_sp_anexo_ii_art33';
const URL =
  'https://legislacao.fazenda.sp.gov.br/Paginas/an2art033.aspx';

function ncmEnquadra(ncm) {
  const n = String(ncm || '').replace(/\D/g, '').slice(0, 8);
  if (n.length !== 8) return false;
  if (n.startsWith('22042')) return true; // 2204.2
  if (n === '22043000') return true;
  if (n.startsWith('2205')) return true;
  return false;
}

/**
 * @param {{ ncm: string, uf: string, atividade: string, isSt: boolean }} p
 */
function resolverArt33({ ncm, uf, atividade, isSt }) {
  if (String(uf || '').toUpperCase() !== 'SP') return null;
  if (isSt) return null;
  if (atividade !== 'industria') return null; // só fabricante
  if (!ncmEnquadra(ncm)) return null;

  return {
    cstIcms: CST,
    cBenef: CBENEF,
    fonte: FONTE,
    alerta:
      `${FONTE} cBenef=${CBENEF} (vinho/mosto/vermut — saída interna fabricante)`,
  };
}

module.exports = {
  CBENEF, CST, FONTE, URL, ncmEnquadra, resolverArt33,
};
