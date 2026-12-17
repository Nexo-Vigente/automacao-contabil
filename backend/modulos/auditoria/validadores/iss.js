/** Validador — guia de ISS municipal (Lucro Presumido). */
module.exports = require('./_lp-delegador').criar({
  tipo: 'iss',
  label: 'guia de ISS municipal (Lucro Presumido)',
  reconhece(texto, filename) {
    const t = String(texto || '').toLowerCase();
    const f = String(filename || '').toLowerCase();
    return (
      t.includes('imposto sobre servi')
      || t.includes('issqn')
      || /\biss\b/.test(t)
      || t.includes('prefeitura')
      || t.includes('damsp')
      || f.includes('iss')
    );
  },
});
