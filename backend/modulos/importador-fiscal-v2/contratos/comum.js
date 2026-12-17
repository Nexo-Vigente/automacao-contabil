'use strict';

function exigirTexto(valor, codigo) {
  const texto = String(valor || '').trim();
  if (!texto) throw new Error(codigo);
  return texto;
}

function congelarProfundo(valor, vistos = new WeakSet()) {
  if (!valor || typeof valor !== 'object' || Buffer.isBuffer(valor) || vistos.has(valor)) return valor;
  vistos.add(valor);
  for (const item of Object.values(valor)) congelarProfundo(item, vistos);
  return Object.freeze(valor);
}

module.exports = { exigirTexto, congelarProfundo };
