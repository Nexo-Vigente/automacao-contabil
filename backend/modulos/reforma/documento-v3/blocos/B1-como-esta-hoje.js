// /**
//  * Bloco B1 — Como você está hoje (resumo em cards)
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'B1',
//   titulo: 'Como você está hoje',
//   descricao: 'Cards resumo — faturamento mês/12m, alíquota efetiva e DAS',
// };
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function fatChipsHtml(bases, notasSemFat) {
//   const chips = [];
//   for (const b of bases || []) {
//     const tipo = b.tipoLabel || (b.familia === 'comercio' ? 'Comércio' : 'Serviço');
//     const titulo = b.anexosLabel ? `${tipo} · ${b.anexosLabel}` : tipo;
//     chips.push(
//       `<div class="fat-chip"><span>${esc(titulo)}</span><b>${esc(b.label || '—')} · ${fBRL2(b.valor)}</b></div>`
//     );
//   }
//   for (const t of notasSemFat || []) {
//     chips.push(
//       `<div class="fat-chip fat-chip--warn"><span>Sem faturamento</span><b>${esc(t)} · últimos 12 meses</b></div>`
//     );
//   }
//   if (!chips.length) return '';
//   return `<div class="fat-chips">${chips.join('')}</div>`;
// }
//
// /** Só alerta quando há risco de o leitor somar cenários. */
// function legendaDas(r) {
//   const temGuiaMista = (r.totaisGuia || []).some((t) => !t.guiaBlend);
//   if (temGuiaMista) {
//     return '<div class="leg">Guia = mercadoria + <b>um</b> cenário de serviço — não some os cenários.</div>';
//   }
//   if (r.multiCenario) {
//     return '<div class="leg">Cenários de serviço = alternativas (Fator R) — <b>não some</b>.</div>';
//   }
//   return '';
// }
//
// /**
//  * @param {{ resumoHoje?: object }} ctx
//  */
// function render(ctx = {}) {
//   const r = ctx.resumoHoje;
//   if (!r) {
//     return `<div class="bloco bloco-B1" data-bloco="B1">
//   <div class="sec">
//     <div class="b1-cap">Como você está hoje</div>
//     <hr class="b1-cap-rule">
//     <p class="txt muted">Sem base de faturamento.</p>
//   </div>
// </div>`;
//   }
//
//   const chips = fatChipsHtml(r.bases, r.notasSemFat);
//   const fatMesSub = chips || `<div class="s">${esc(r.labelFatMes || '—')}</div>`;
//   const multiFs = r.multiCenario ? '11px' : 'inherit';
//
//   return `<div class="bloco bloco-B1" data-bloco="B1">
//   <div class="sec">
//     <div class="b1-cap">Como você está hoje</div>
//     <hr class="b1-cap-rule">
//     <div class="stats">
//       <div class="stat stat--fat">
//         <div class="k">Faturamento do mês</div>
//         <div class="v">${fBRL2(r.faturamentoMes)}</div>
//         ${fatMesSub}
//       </div>
//       <div class="stat">
//         <div class="k">Faturamento 12 meses</div>
//         <div class="v">${fBRL2(r.faturamento12m)}</div>
//         <div class="s">RBT12</div>
//       </div>
//       <div class="stat">
//         <div class="k">Alíquota efetiva</div>
//         <div class="v" style="font-size:${multiFs}">${esc(r.aliqValor)}</div>
//         <div class="s">${esc(r.aliqSub)}</div>
//       </div>
//       <div class="stat hero">
//         <div class="k">DAS do mês</div>
//         <div class="v" style="font-size:${multiFs}">${esc(r.dasValor)}</div>
//         <div class="s">${esc(r.dasLabel)}</div>
//       </div>
//     </div>
//     ${legendaDas(r)}
//   </div>
// </div>`;
// }
//
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — fotografia atual sobre receita canônica e Anexo comprovado
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'B1',
  titulo: 'Como você está hoje',
  descricao: 'Faturamento documental, alíquota efetiva e DAS atual verificáveis',
  regimes: ['simples'],
};

function fBRL(centavos) {
  return (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function fPct(valor) {
  return `${Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}%`;
}

function labelCompetencia(competencia) {
  const valor = String(competencia || '');
  return /^\d{6}$/.test(valor) ? `${valor.slice(4, 6)}/${valor.slice(0, 4)}` : valor;
}

function chipsBases(atual) {
  if (!Array.isArray(atual.bases) || !atual.bases.length) return '';
  const mes = labelCompetencia(atual.competencia);
  return '<div class="fat-chips">' + atual.bases.map((base) => {
    const anexos = base.anexos?.length ? ` · ${base.anexos.join('/')}` : '';
    return '<div class="fat-chip"><span>' + esc(base.label + anexos) + '</span><b>'
      + esc(mes) + ' · ' + fBRL(base.valorCentavos) + '</b></div>';
  }).join('') + '</div>';
}

function linhasCenario(itens, hero = false) {
  const modificador = hero ? ' b1-scenario-lines--hero' : '';
  return '<div class="b1-scenario-lines' + modificador + '">'
    + itens.map((item) => '<div class="b1-scenario-line"><span>'
      + esc(item.label) + '</span><b>' + esc(item.valor) + '</b></div>').join('')
    + '</div>';
}

function corpoStats(atual) {
  const variaveis = atual.multiCenario
    ? atual.cenarios.flatMap((cenario) => cenario.parcelas.filter((p) => p.cenario)) : [];
  const aliq = atual.calculavel ? fPct(atual.aliquotaEfetiva) : '—';
  const das = atual.calculavel ? fBRL(atual.dasMesCentavos) : '—';
  const aliqConteudo = atual.multiCenario
    ? linhasCenario(variaveis.map((p) => ({ label: p.anexo, valor: fPct(p.percentual) })))
    : '<div class="v">' + esc(aliq) + '</div>';
  const dasConteudo = atual.multiCenario
    ? linhasCenario(atual.cenarios.map((cenario) => ({
      label: cenario.anexosLabel, valor: fBRL(cenario.dasMesCentavos),
    })), true)
    : '<div class="v">' + esc(das) + '</div>';
  const anexos = atual.multiCenario
    ? `Anexos ${[...new Set(variaveis.map((p) => p.anexo))].join(' e ')} — cenários`
    : (atual.calculavel
      ? `Anexo${atual.parcelas.length > 1 ? 's' : ''} ${atual.parcelas.map((p) => p.anexo).join(' + ')}`
      : atual.motivo);
  const detalhe = atual.multiCenario
    ? 'Guia = parcela fixa + um cenário alternativo — não some os cenários.'
    : (atual.calculavel
      ? atual.parcelas.map((p) => `${p.label} · Anexo ${p.anexo} · ${fPct(p.percentual)}`).join(' · ')
      : `Cálculo não fechado: ${atual.motivo}.`);
  const alertaSemValor = atual.documentosSemValor
    ? ` Há ${atual.documentosSemValor} nota(s) sem valor fora da soma.` : '';
  return '<div class="stats">'
    + '<div class="stat stat--fat"><div class="k">Faturamento do mês</div>'
    + '<div class="v">' + fBRL(atual.faturamentoMesCentavos) + '</div>'
    + (chipsBases(atual) || '<div class="s">' + esc(labelCompetencia(atual.competencia)) + ' · camada fiscal V3</div>') + '</div>'
    + '<div class="stat"><div class="k">Faturamento 12 meses</div>'
    + '<div class="v">' + fBRL(atual.faturamento12mCentavos) + '</div><div class="s">RBT12 documental</div></div>'
    + '<div class="stat"><div class="k">Alíquota efetiva</div>' + aliqConteudo
    + '<div class="s">' + esc(anexos) + '</div></div>'
    + '<div class="stat hero"><div class="k">DAS do mês</div>' + dasConteudo
    + '<div class="s">' + (atual.multiCenario ? 'total da guia por cenário'
      : (atual.calculavel ? 'guia calculada pelas parcelas confirmadas' : 'aguarda prova cadastral'))
    + '</div></div></div><div class="leg b1-leg">' + esc(detalhe + alertaSemValor) + '</div>';
}

function tituloFaixa(texto) {
  return '<div class="sec-h b1-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function render(ctx = {}) {
  const atual = ctx.situacaoAtual;
  if (!atual) throw new Error('DOCUMENTO_V3_B1_SITUACAO_AUSENTE');
  const cabeca = '<div class="rt3-bloco bloco-B1" data-bloco="B1"><div class="sec">'
    + '<div class="rt3-cap b1-cap">Como você está hoje</div>'
    + '<hr class="rt3-cap-rule b1-cap-rule">';
  if (ctx.situacaoFilial && ctx.situacaoPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpoStats(atual)
      + tituloFaixa('Filial') + corpoStats(ctx.situacaoFilial)
      + tituloFaixa('Pessoa jurídica') + corpoStats(ctx.situacaoPessoaJuridica)
      + '<div class="leg b1-leg">Matriz e filial isoladas; a pessoa jurídica usa o RBT12 somado. '
      + 'O DAS aglutinado não é a soma dos dois DAS.</div></div></div>';
  }
  return cabeca + corpoStats(atual) + '</div></div>';
}

function css() {
  return [
    '.bloco-B1 .stats{margin-top:8px}',
    '.bloco-B1 .leg{margin-top:8px}',
    '.bloco-B1 .stat.hero{background:var(--brand,var(--surface,var(--navy,#15223f)));border-color:var(--brand,var(--surface,var(--navy,#15223f)))}',
    '.bloco-B1 .stat.hero .k,.bloco-B1 .stat.hero .v,.bloco-B1 .stat.hero .s{color:var(--on-brand,var(--on-surface,#fff))}',
    '.bloco-B1 .fat-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:7px}',
    '.bloco-B1 .fat-chip{display:flex;flex-direction:column;gap:1px;align-items:flex-start;border:1px solid var(--line,#e6e8ec);border-radius:6px;padding:3px 6px;font-size:7px;line-height:1.25;color:var(--muted,#5a6473)}',
    '.bloco-B1 .fat-chip b{color:var(--title-safe,var(--ink,#1f2733))}',
    '.bloco-B1 .b1-scenario-lines{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin-top:7px}',
    '.bloco-B1 .b1-scenario-line{display:flex;gap:5px;align-items:center;border:1px solid var(--line,#e6e8ec);border-radius:6px;padding:3px 6px;font-size:7px;line-height:1.2;color:var(--muted,#5a6473)}',
    '.bloco-B1 .b1-scenario-line b{font-size:9px;color:var(--title-safe,var(--ink,#1f2733))}',
    '.bloco-B1 .hero .b1-scenario-line{border-color:color-mix(in srgb,var(--on-brand,var(--on-surface,#fff)) 36%,transparent)}',
    '.bloco-B1 .hero .b1-scenario-line span,.bloco-B1 .hero .b1-scenario-line b{color:var(--on-brand,var(--on-surface,#fff))}',
    '.bloco-B1 .b1-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-B1 .b1-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-B1 .b1-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
    '.bloco-B1 .sec > .leg.b1-leg + .b1-faixa-h{margin-top:16px}',
  ].join('\n');
}

module.exports = { META, render, css, labelCompetencia };
