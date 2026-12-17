// ─────────────────────────────────────────────────────────────────────────────
// LEGADO V2 — CÓPIA INTEGRAL IMUTÁVEL
// Origem: documento-v2/blocos/A3-timeline.js
// Para recuperar a fonte, remova somente o prefixo `// ` de cada linha abaixo.
// Este trecho é referência de auditoria; não é executado nem atualizado.
// ─────────────────────────────────────────────────────────────────────────────
// /**
//  * Bloco A3 — Timeline da Reforma + “em poucas palavras”
//  * Mapa HOJE → CBS/IBS (mesmo visual do “o que muda”) + linha 2026–2033.
//  */
// 'use strict';
//
// const META = {
//   id: 'A3',
//   titulo: 'Timeline da Reforma',
//   descricao: 'Mapa PIS/COFINS→CBS · ICMS/ISS→IBS + linha do tempo 2026–2033',
// };
//
// function render() {
//   return `<div class="bloco bloco-A3" data-bloco="A3">
//   <div class="sec">
//     <div class="sec-h"><div class="bar"></div><h2>A reforma em poucas palavras</h2></div>
//     <p class="txt">EC 132/2023 e LC 214/2025. A mudança é gradual e <b>já começou</b> — o que cada tributo vira:</p>
//     <div class="trans a3-mapa">
//       <div class="tlabel">HOJE você recolhe</div>
//       <div class="trow">
//         <div class="tcell"><span>PIS + COFINS</span><i>federal</i></div>
//         <div class="tcell"><span>ICMS + ISS</span><i>estadual / municipal</i></div>
//         <div class="tcell"><span>IRPJ + CSLL + CPP</span><i>(e IPI, se houver)</i></div>
//       </div>
//       <div class="tarrow">▼&nbsp;&nbsp;com a reforma, vira&nbsp;&nbsp;▼</div>
//       <div class="tlabel gold">DEPOIS DA REFORMA</div>
//       <div class="trow">
//         <div class="tcell new"><span>CBS</span><i>← PIS + COFINS · federal</i></div>
//         <div class="tcell new"><span>IBS</span><i>← ICMS + ISS · estadual/municipal</i></div>
//         <div class="tcell"><span>IRPJ + CSLL + CPP</span><i>não muda nesta partilha</i></div>
//       </div>
//     </div>
//     <div class="leg a3-leg">CBS ← PIS/COFINS · IBS ← ICMS/ISS · IRPJ/CSLL/CPP permanecem. IPI, quando houver, fica fora do IVA.</div>
//     <p class="txt a3-crono"><b>Cronograma:</b></p>
//     <div class="tl"><div class="steps">
//       <div class="step full"><div class="dot"></div><div class="yr">2026</div><div class="lb">Ano de teste</div></div>
//       <div class="step"><div class="dot"></div><div class="yr">2027</div><div class="lb">Entra a CBS<br>(fim do PIS/COFINS)</div></div>
//       <div class="step"><div class="dot"></div><div class="yr">2029–32</div><div class="lb">IBS entra<br>gradualmente</div></div>
//       <div class="step"><div class="dot"></div><div class="yr">2033</div><div class="lb">Sistema novo<br>pleno</div></div>
//     </div></div>
//   </div>
// </div>`;
// }
//
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — implementação executada pelo documento 3.001
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const META = {
  id: 'A3',
  titulo: 'Timeline da Reforma',
  descricao: 'Mapa PIS/COFINS→CBS · ICMS/ISS→IBS + linha do tempo 2026–2033',
};

/**
 * O A3 é editorial: não lê empresa, banco ou resolução do motor. Seu CSS era
 * repartido entre o montador e `documento.css` na V2; na V3 ele mora inteiro
 * aqui, sem dependência de apresentação legada.
 */
function css() {
  return `
.bloco-A3 .sec-h{display:flex;align-items:center;gap:8px;margin:14px 0 8px}
.bloco-A3 .sec-h .bar{width:4px;height:14px;background:var(--gold);border-radius:2px}
.bloco-A3 .sec-h h2{font-size:12px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;margin:0;color:#1f2733!important}
.bloco-A3 .txt{font-size:11px;line-height:1.5;color:#1f2733!important;margin:0 0 10px}
.bloco-A3 .txt b{font-weight:700;color:#1f2733!important}
.bloco-A3 .trans{border:1px solid var(--line,#e1e5eb);border-radius:6px;padding:6px 8px;background:#fbfcfd}
.bloco-A3 .tlabel{font-size:8px;font-weight:800;letter-spacing:.6px;color:var(--muted,#5a6473);text-transform:uppercase;margin-bottom:4px}
.bloco-A3 .tlabel.gold{color:#8a6d1f;margin-top:2px}
.bloco-A3 .trow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
.bloco-A3 .tcell{border:1px solid var(--line,#e1e5eb);border-radius:5px;background:#fff;padding:4px 5px;text-align:center}
.bloco-A3 .tcell span{display:block;font-size:8px;font-weight:800;color:var(--muted,#5a6473)}
.bloco-A3 .tcell i{display:block;font-size:7px;font-style:normal;color:#9aa4b2;margin-top:1px}
.bloco-A3 .tcell.new{background:#fff8e8;border-color:var(--highlight,var(--gold))}
.bloco-A3 .tcell.new span{color:#8a6d1f}
.bloco-A3 .tarrow{text-align:center;font-size:7.5px;font-weight:800;color:var(--highlight,var(--gold));letter-spacing:.5px;margin:3px 0 2px}
.bloco-A3 .leg{font-size:7.5px;line-height:1.3;color:var(--muted,#5a6473);margin-top:2px}
.bloco-A3 .a3-mapa{margin:8px 0 6px}
.bloco-A3 .a3-leg{margin:4px 0 10px}
.bloco-A3 .a3-crono{margin:10px 0 6px}
.bloco-A3 .tl{border:1px solid #e6e8ec;border-radius:6px;padding:5px 8px 4px;background:#f6f7f9;margin:0}
.bloco-A3 .steps{display:flex;align-items:flex-start;gap:0;flex-wrap:nowrap}
.bloco-A3 .step{flex:1;text-align:center;position:relative;padding:0 4px;border:none;background:transparent}
.bloco-A3 .step:not(:last-child):after{content:"";position:absolute;top:5px;left:50%;width:100%;height:2px;background:var(--gold);opacity:.4}
.bloco-A3 .step .dot{width:11px;height:11px;border-radius:50%;background:#fff;border:3px solid var(--gold);margin:0 auto 6px;position:relative;z-index:2}
.bloco-A3 .step.full .dot{background:var(--gold)}
.bloco-A3 .step .yr{font-size:10px;font-weight:800;color:#1f2733!important}
.bloco-A3 .step .lb{font-size:7px;color:#5a6473!important;line-height:1.25;margin-top:2px}
`.trim();
}

function render() {
  return `<div class="rt3-bloco bloco-A3" data-bloco="A3">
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

module.exports = { META, render, css };
