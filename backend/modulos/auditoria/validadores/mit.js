/** Validador — recibo MIT / DARF DCTFWeb (Lucro Presumido). */
module.exports = require('./_lp-delegador').criar({
  tipo: 'mit',
  label: 'recibo MIT / DCTFWeb (Lucro Presumido)',
  reconhece(texto, filename) {
    const t = String(texto || '').toLowerCase();
    const f = String(filename || '').toLowerCase();
    return (
      t.includes('dctfweb')
      || /\bmit\b/.test(t)
      || t.includes('débitos e créditos')
      || t.includes('debitos e creditos')
      || t.includes('módulo de inclusão')
      || t.includes('modulo de inclusao')
      || /recibo[_\s-]*\d{14}[_\s-]*\d{2}\d{4}/i.test(f)
    );
  },
});
