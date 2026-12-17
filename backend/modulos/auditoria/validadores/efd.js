/** Validador — recibo EFD-Contribuições (PIS/COFINS, Lucro Presumido). */
module.exports = require('./_lp-delegador').criar({
  tipo: 'efd',
  label: 'recibo EFD-Contribuições (Lucro Presumido)',
  reconhece(texto, filename) {
    const t = String(texto || '').toLowerCase();
    const f = String(filename || '').toLowerCase();
    return (
      t.includes('efd-contribui')
      || t.includes('efd contribui')
      || t.includes('escrituração fiscal digital')
      || t.includes('escrituracao fiscal digital')
      || t.includes('apuração das contribuições sociais')
      || t.includes('apuracao das contribuicoes sociais')
      || f.includes('efd')
      || f.includes('sped')
      || f.includes('contribuic')
    );
  },
});
