/**
 * Extrai checklist (plano de tarefas) do texto do Consultor.
 * Detecta ☐/✅ e markdown checkboxes (- [ ] / - [x]).
 */

const RE_ITEM = /^[\s]*(?:[-*]\s*\[([ xX])\]|([☐✅⬜✓]))\s*(.+)$/gm;

function extrairPlano(texto) {
  if (!texto) return null;
  const itens = [];
  let m;
  RE_ITEM.lastIndex = 0;
  while ((m = RE_ITEM.exec(texto)) !== null) {
    const checkbox = m[1];
    const emoji = m[2];
    const feito = checkbox
      ? checkbox.toLowerCase() === 'x'
      : (emoji === '✅' || emoji === '✓');
    itens.push({ texto: m[3].trim(), feito });
  }
  return itens.length >= 2 ? { itens } : null;
}

function atualizarItemPlano(plano, indice, feito) {
  if (!plano?.itens?.[indice]) return plano;
  plano.itens[indice].feito = feito;
  return plano;
}

module.exports = { extrairPlano, atualizarItemPlano };
