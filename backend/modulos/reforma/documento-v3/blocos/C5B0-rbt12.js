'use strict';

const origem = require('./B0-base-analise');

const META = Object.freeze({
  id: 'C5B0',
  titulo: 'RBT12',
  descricao: 'Reapresenta no capítulo de Lucro Presumido a mesma receita histórica consolidada pelo B0',
  regimes: Object.freeze(['lucro_presumido']),
});

function render(ctx = {}) {
  const html = origem.render(ctx);
  const raiz = '<div class="rt3-bloco bloco-B0" data-bloco="B0">';
  if (!html.startsWith(raiz)) throw new Error('DOCUMENTO_V3_C5B0_RAIZ_B0_INVALIDA');
  return html.replace(raiz,
    '<div class="rt3-bloco bloco-B0 bloco-C5B0" data-bloco="C5B0" data-reuso="B0">');
}

module.exports = { META, render, css: origem.css };
