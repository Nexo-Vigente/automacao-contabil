/**
 * Bloco A3 — Timeline da Reforma + “em poucas palavras”
 * Mapa HOJE → CBS/IBS (mesmo visual do “o que muda”) + linha 2026–2033.
 */
'use strict';

const META = {
  id: 'A3',
  titulo: 'Timeline da Reforma',
  descricao: 'Mapa PIS/COFINS→CBS · ICMS/ISS→IBS + linha do tempo 2026–2033',
};

function render() {
  return `<div class="bloco bloco-A3" data-bloco="A3">
  <div class="sec">
    <div class="sec-h"><div class="bar"></div><h2>A reforma em poucas palavras</h2></div>
    <p class="txt">EC 132/2023 e LC 214/2025. A mudança é gradual e <b>já começou</b> — o que cada tributo vira:</p>
    <div class="trans a3-mapa">
      <div class="tlabel">HOJE você recolhe</div>
      <div class="trow">
        <div class="tcell"><span>PIS + COFINS</span><i>federal</i></div>
        <div class="tcell"><span>ICMS + ISS</span><i>estadual / municipal</i></div>
        <div class="tcell"><span>IRPJ + CSLL + CPP</span><i>(e IPI, se houver)</i></div>
      </div>
      <div class="tarrow">▼&nbsp;&nbsp;com a reforma, vira&nbsp;&nbsp;▼</div>
      <div class="tlabel gold">DEPOIS DA REFORMA</div>
      <div class="trow">
        <div class="tcell new"><span>CBS</span><i>← PIS + COFINS · federal</i></div>
        <div class="tcell new"><span>IBS</span><i>← ICMS + ISS · estadual/municipal</i></div>
        <div class="tcell"><span>IRPJ + CSLL + CPP</span><i>não muda nesta partilha</i></div>
      </div>
    </div>
    <div class="leg a3-leg">CBS ← PIS/COFINS · IBS ← ICMS/ISS · IRPJ/CSLL/CPP permanecem. IPI, quando houver, fica fora do IVA.</div>
    <p class="txt a3-crono"><b>Cronograma:</b></p>
    <div class="tl"><div class="steps">
      <div class="step full"><div class="dot"></div><div class="yr">2026</div><div class="lb">Ano de teste</div></div>
      <div class="step"><div class="dot"></div><div class="yr">2027</div><div class="lb">Entra a CBS<br>(fim do PIS/COFINS)</div></div>
      <div class="step"><div class="dot"></div><div class="yr">2029–32</div><div class="lb">IBS entra<br>gradualmente</div></div>
      <div class="step"><div class="dot"></div><div class="yr">2033</div><div class="lb">Sistema novo<br>pleno</div></div>
    </div></div>
  </div>
</div>`;
}

module.exports = { META, render };
