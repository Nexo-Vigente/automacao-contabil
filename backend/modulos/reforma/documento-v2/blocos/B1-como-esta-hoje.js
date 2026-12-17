/**
 * Bloco B1 — Como você está hoje (resumo em cards)
 */
'use strict';

const { esc } = require('../tema');

const META = {
  id: 'B1',
  titulo: 'Como você está hoje',
  descricao: 'Cards resumo — faturamento mês/12m, alíquota efetiva e DAS',
};

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fatChipsHtml(bases, notasSemFat) {
  const chips = [];
  for (const b of bases || []) {
    const tipo = b.tipoLabel || (b.familia === 'comercio' ? 'Comércio' : 'Serviço');
    const titulo = b.anexosLabel ? `${tipo} · ${b.anexosLabel}` : tipo;
    chips.push(
      `<div class="fat-chip"><span>${esc(titulo)}</span><b>${esc(b.label || '—')} · ${fBRL2(b.valor)}</b></div>`
    );
  }
  for (const t of notasSemFat || []) {
    chips.push(
      `<div class="fat-chip fat-chip--warn"><span>Sem faturamento</span><b>${esc(t)} · últimos 12 meses</b></div>`
    );
  }
  if (!chips.length) return '';
  return `<div class="fat-chips">${chips.join('')}</div>`;
}

/** Só alerta quando há risco de o leitor somar cenários. */
function legendaDas(r) {
  const temGuiaMista = (r.totaisGuia || []).some((t) => !t.guiaBlend);
  if (temGuiaMista) {
    return '<div class="leg">Guia = mercadoria + <b>um</b> cenário de serviço — não some os cenários.</div>';
  }
  if (r.multiCenario) {
    return '<div class="leg">Cenários de serviço = alternativas (Fator R) — <b>não some</b>.</div>';
  }
  return '';
}

/**
 * @param {{ resumoHoje?: object }} ctx
 */
function render(ctx = {}) {
  const r = ctx.resumoHoje;
  if (!r) {
    return `<div class="bloco bloco-B1" data-bloco="B1">
  <div class="sec">
    <div class="b1-cap">Como você está hoje</div>
    <hr class="b1-cap-rule">
    <p class="txt muted">Sem base de faturamento.</p>
  </div>
</div>`;
  }

  const chips = fatChipsHtml(r.bases, r.notasSemFat);
  const fatMesSub = chips || `<div class="s">${esc(r.labelFatMes || '—')}</div>`;
  const multiFs = r.multiCenario ? '11px' : 'inherit';

  return `<div class="bloco bloco-B1" data-bloco="B1">
  <div class="sec">
    <div class="b1-cap">Como você está hoje</div>
    <hr class="b1-cap-rule">
    <div class="stats">
      <div class="stat stat--fat">
        <div class="k">Faturamento do mês</div>
        <div class="v">${fBRL2(r.faturamentoMes)}</div>
        ${fatMesSub}
      </div>
      <div class="stat">
        <div class="k">Faturamento 12 meses</div>
        <div class="v">${fBRL2(r.faturamento12m)}</div>
        <div class="s">RBT12</div>
      </div>
      <div class="stat">
        <div class="k">Alíquota efetiva</div>
        <div class="v" style="font-size:${multiFs}">${esc(r.aliqValor)}</div>
        <div class="s">${esc(r.aliqSub)}</div>
      </div>
      <div class="stat hero">
        <div class="k">DAS do mês</div>
        <div class="v" style="font-size:${multiFs}">${esc(r.dasValor)}</div>
        <div class="s">${esc(r.dasLabel)}</div>
      </div>
    </div>
    ${legendaDas(r)}
  </div>
</div>`;
}

module.exports = { META, render };
