/**
 * Bloco A1 — abertura do documento 3.001.
 *
 * É um bloco editorial: não lê empresa nem resultado do motor. O texto e o
 * desenho permanecem iguais aos da 2.001 para que a comparação entre versões
 * revele somente diferenças reais dos blocos tributários que virão depois.
 *
 * CSS 100% neste arquivo: o montador o recolhe via `css()` apenas no PDF; na
 * Tela, a classe compartilhada `bloco-A1` continua usando o Reforma.css.
 */
'use strict';

const META = {
  id: 'A1',
  titulo: 'Intro da Reforma',
  descricao: 'Título + texto de abertura (história / valor do escritório)',
};

function css() {
  return `
.bloco-A1{margin:0 0 4px;padding-top:2px}
.bloco-A1 .title{
  font-size:22px;font-weight:800;line-height:1.15;margin:4px 0 8px;
  color:#1f2733!important
}
.bloco-A1 .title em{font-style:normal;color:#1f2733!important}
.bloco-A1 .lead{
  font-size:12px;line-height:1.55;color:#5a6473!important;
  margin:0 0 4px;max-width:720px
}
.bloco-A1 .lead b{color:#1f2733!important}
`.trim();
}

function render() {
  return `<div class="rt3-bloco bloco-A1" data-bloco="A1">
  <div class="title">A Reforma Tributária e <em>a sua empresa</em></div>
  <p class="lead"><b>O Brasil está vivendo a maior mudança tributária em 60 anos.</b> O nosso escritório está investindo em tecnologia para que você atravesse esse momento com mais informação, mais números e mais clareza — <b>muito mais valor, pelo mesmo preço da sua contabilidade de hoje.</b></p>
</div>`;
}

module.exports = { META, render, css };
