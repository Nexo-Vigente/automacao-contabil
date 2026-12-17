'use strict';

const origem = require('./C0D-emissao-cnae');

const META = Object.freeze({
  id: 'C5D',
  titulo: 'Emissão por atividade',
  descricao: 'Reapresenta no capítulo de Lucro Presumido a mesma emissão consolidada pelo C0D',
  regimes: Object.freeze(['lucro_presumido']),
});

function render(ctx = {}) {
  const html = origem.render(ctx);
  const raiz = '<div class="rt3-bloco bloco-C0D" data-bloco="C0D">';
  if (!html.startsWith(raiz)) throw new Error('DOCUMENTO_V3_C5D_RAIZ_C0D_INVALIDA');
  return html.replace(raiz,
    '<div class="rt3-bloco bloco-C0D bloco-C5D" data-bloco="C5D" data-reuso="C0D">');
}

module.exports = { META, render, css: origem.css };
