/** Validador — guia de parcelamento tributário (DAS/DARF, REFIS, PERT, SISPAR). */
module.exports = require('./_lp-delegador').criar({
  tipo: 'parcelamento',
  label: 'guia de parcelamento tributário',
  reconhece(texto, filename) {
    const t = String(texto || '').toLowerCase();
    const f = String(filename || '').toLowerCase();
    return (
      t.includes('parcelament')
      || t.includes('refis')
      || t.includes('pert')
      || t.includes('parcsn')
      || t.includes('sispar')
      || t.includes('pgfn')
      || t.includes('documento de arrecad')
      || (t.includes('guia de recolhimento') && (t.includes('darf') || t.includes('simples')))
      || f.includes('parcelamento')
      || f.includes('refis')
      || f.includes('pert')
    );
  },
});
