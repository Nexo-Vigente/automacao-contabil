/**
 * Bloco A1 — Intro / título da análise
 * "A Reforma Tributária e a sua empresa" + lead do escritório.
 */
'use strict';

const META = {
  id: 'A1',
  titulo: 'Intro da Reforma',
  descricao: 'Título + texto de abertura (história / valor do escritório)',
};

function render() {
  return `<div class="bloco bloco-A1" data-bloco="A1">
  <div class="title">A Reforma Tributária e <em>a sua empresa</em></div>
  <p class="lead"><b>O Brasil está vivendo a maior mudança tributária em 60 anos.</b> O nosso escritório está investindo em tecnologia para que você atravesse esse momento com mais informação, mais números e mais clareza — <b>muito mais valor, pelo mesmo preço da sua contabilidade de hoje.</b></p>
</div>`;
}

module.exports = { META, render };
