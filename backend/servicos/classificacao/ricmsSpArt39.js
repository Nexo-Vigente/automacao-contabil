/**
 * RICMS/SP Anexo II art. 39 — redução de BC (carga 12%) em saídas internas
 * de produtos alimentícios por fabricante ou atacadista.
 *
 * Fonte oficial:
 * https://legislacao.fazenda.sp.gov.br/Paginas/an2art039.aspx
 * cBenef SEFAZ-SP: SP020390 (CST 20/70).
 *
 * O motor de cadastro assume operação-padrão: saída interna B2B
 * (não consumidor final / não destinatário Simples). Destino real da nota
 * continua responsabilidade da emissão — aqui só o enquadramento do produto.
 *
 * §1º, 1, b: NÃO se aplica a produto sujeito a ST → quem chama passa isSt=true.
 */

const CBENEF = 'SP020390';
const CST = '20';
const FONTE = 'ricms_sp_anexo_ii_art39';
const URL =
  'https://legislacao.fazenda.sp.gov.br/Paginas/an2art039.aspx';

/** Exclusões expressas do inciso II (capítulo 4) — redação vigente. */
const EXC_CAP4 = new Set(['04011010', '04012010', '04031000', '04039000']);

/**
 * Capítulos/posições do art. 39 (redação vigente no portal SEFAZ-SP).
 * Cap. 15: “óleos vegetais comestíveis” — não o capítulo inteiro (há gorduras
 * animais etc.); cobrimos só a faixa usual de óleos vegetais 1507–1515.
 */
function ncmEnquadra(ncm) {
  const n = String(ncm || '').replace(/\D/g, '').slice(0, 8);
  if (n.length !== 8) return false;
  if (EXC_CAP4.has(n)) return false;
  if (n.startsWith('20091')) return false; // suco de laranja — inciso XIII

  const cap = n.slice(0, 2);
  const pos = n.slice(0, 4);

  if (cap === '03') return true;
  if (cap === '04') return true;
  if (cap === '07') return true;
  if (cap === '08') return true;
  if (pos >= '0902' && pos <= '0910') return true;
  if (cap === '11') return true;
  if (cap === '12') return true;
  if (pos >= '1507' && pos <= '1515') return true;
  if (cap === '16') return true;
  if (cap === '17') return true;
  if (cap === '18') return true;
  if (cap === '19') return true;
  if (cap === '20') return true;
  if (cap === '21') return true;
  if (n === '22090000') return true;
  if (n === '22029900') return true;
  return false;
}

/**
 * @param {{ ncm: string, uf: string, atividade: string, isSt: boolean }} p
 * @returns {null|{ cstIcms: string, cBenef: string, fonte: string, alerta: string }}
 */
function resolverArt39({ ncm, uf, atividade, isSt }) {
  if (String(uf || '').toUpperCase() !== 'SP') return null;
  if (isSt) return null; // §1º, 1, b
  if (atividade !== 'industria' && atividade !== 'atacado') return null;
  if (!ncmEnquadra(ncm)) return null;

  return {
    cstIcms: CST,
    cBenef: CBENEF,
    fonte: FONTE,
    alerta:
      `${FONTE} cBenef=${CBENEF} (saída interna fabricante/atacadista;`
      + ' não aplica a consumidor final nem a destinatário Simples)',
  };
}

module.exports = {
  CBENEF,
  CST,
  FONTE,
  URL,
  ncmEnquadra,
  resolverArt39,
};
