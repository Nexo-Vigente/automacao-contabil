/** Validador — comprovante e-Social / DCTF Web (pró-labore, Lucro Presumido). */
module.exports = require('./_lp-delegador').criar({
  tipo: 'esocial',
  label: 'comprovante e-Social / DCTF Web (pró-labore)',
  reconhece(texto, filename) {
    const t = String(texto || '').toLowerCase();
    const f = String(filename || '').toLowerCase();
    return (
      t.includes('esocial')
      || t.includes('e-social')
      || t.includes('pró-labore')
      || t.includes('pro-labore')
      || (t.includes('dctf') && t.includes('web'))
      || f.includes('esocial')
    );
  },
});
