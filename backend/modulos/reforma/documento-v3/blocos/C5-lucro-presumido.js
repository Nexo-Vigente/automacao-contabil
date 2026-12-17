'use strict';

const META = Object.freeze({
  id: 'C5',
  titulo: 'Reforma Tributária - Lucro Presumido',
  descricao: 'Abertura da futura comparação com o Lucro Presumido',
  regimes: Object.freeze(['lucro_presumido']),
});

function render() {
  return `<div class="rt3-bloco bloco-C5" data-bloco="C5">
  <div class="sec">
    <div class="rt3-cap c5-cap">Reforma Tributária - Lucro Presumido</div>
    <hr class="rt3-cap-rule c5-cap-rule">
  </div>
</div>`;
}

function css() {
  return `.bloco-C5 .c5-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C5 .c5-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(300px,70%)}`;
}

module.exports = { META, render, css };
