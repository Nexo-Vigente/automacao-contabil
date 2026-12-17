/**
 * Bloco C2 — Simulação (casca única, dirigida por fatos do motor).
 * Exporta `renderCascaHtml` para C4 espelhar com crédito.
 */
'use strict';

const reformaReceita = require('../../reforma-receita.service');
const { htmlSobraDetalhe } = require('../../reforma-simulacao.service');
const { esc } = require('../tema');

const META = {
  id: 'C2',
  titulo: 'Simulação',
  descricao: 'Normal × híbrido — motor por fatos',
};

function fBRL(n) {
  return `R$ ${(Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fBRL2(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fPct(n) {
  return `${String(Number(n) || 0).replace('.', ',')}%`;
}

function dinheiroMes(custoAnual) {
  if (custoAnual == null) return null;
  return reformaReceita.round2(Number(custoAnual) / 12);
}

function aliqHibrido(row) {
  if (!row || !row.hibridoDisponivel) return '';
  const cbs = row.cbsRatePct != null ? fPct(row.cbsRatePct) : null;
  const ibs = row.ibsRatePct != null ? fPct(row.ibsRatePct) : null;
  const tot = row.ibsCbsRatePct != null ? fPct(row.ibsCbsRatePct) : null;
  let base = '';
  if (cbs != null && ibs != null) {
    base = `CBS ${cbs} · IBS ${ibs} <span class="aliq-tot">(=${tot})</span>`;
  } else if (tot) {
    base = tot;
  }
  if (!base) return '';
  if (row.dasSobraRatePct != null) {
    return `${base}${htmlSobraDetalhe(row)}`;
  }
  return base;
}

function cellValorAliq(valorMes, aliqHtml) {
  if (valorMes == null) {
    return '<td class="cell-aliq-val"><span class="val">—</span></td>';
  }
  const aliq = aliqHtml ? `<span class="aliq">${aliqHtml}</span>` : '';
  return `<td class="cell-aliq-val">${aliq}<span class="val">${fBRL(valorMes)}</span></td>`;
}

function tabelaAnosHtmlPadrao(anos, dasAliq) {
  if (!anos?.length) return '';
  const rows = anos.map((a) => {
    const normalMes = dinheiroMes(a.custoNormal);
    const hibMes = a.hibridoDisponivel ? dinheiroMes(a.custoHibridoAbsorve) : null;
    const cur = a.ano === 2033 ? ' cur' : '';
    return `<tr class="${cur}">
      <td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>
      ${cellValorAliq(normalMes, `DAS ${dasAliq}`)}
      ${cellValorAliq(hibMes, aliqHibrido(a))}
    </tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      <th>Híbrido — empresa paga</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function rotuloRedutor(pack) {
  if (pack.mixRedutores) return 'mix de fatores (aglutinado)';
  const f = Number(pack.fatorAliquota);
  if (!Number.isFinite(f) || f >= 1) return 'sem redutor setorial (alíquota cheia)';
  if (f <= 0) return 'alíquota zero';
  const pct = Math.round((1 - f) * 100);
  const nome = pack.perfilNome ? ` · ${pack.perfilNome}` : '';
  return `redutor −${pct}%${nome}`;
}

function tituloPack(pack, opts = {}) {
  const mes = pack.mesLabel ? ` · ${esc(pack.mesLabel)}` : '';
  const rec = pack.receitaMes != null ? ` · ${fBRL2(pack.receitaMes)}` : '';
  const cen = pack.cenario && !opts.dentroCenario ? ' (cenário)' : '';
  const pct = pack.pctEmissao != null ? ` · ${fPct(pack.pctEmissao)} da emissão` : '';
  const anexoNoTitulo = !opts.dentroCenario;
  if (pack.guiaTotal) {
    return `Simulação — total da guia ${esc(pack.anexosLabel || pack.anexo)}${cen}${mes}${rec}`;
  }
  if (pack.mixRedutores) {
    const anx = anexoNoTitulo ? ` · Anexo ${esc(pack.anexo)}` : '';
    return `Simulação — total (mix de fatores)${anx}${cen}${mes}${rec}`;
  }
  if (pack.porRedutor) {
    const nome = pack.perfilNome ? `${esc(pack.perfilNome)}` : 'Fatia';
    const anx = anexoNoTitulo ? ` · Anexo ${esc(pack.anexo)}` : '';
    return `Simulação — ${nome}${anx}${cen}${mes}${rec}${pct}`;
  }
  return `Simulação — Anexo ${esc(pack.anexo)}${cen}${mes}${rec}`;
}

/** Badge curto do fator (sem repetir o nome do perfil). */
function badgeFatorParte(p) {
  const f = Number(p.fatorAliquota);
  if (!Number.isFinite(f) || f >= 1) {
    return { txt: 'sem redutor', cls: 'c2-mix-passo__badge--cheio' };
  }
  if (f <= 0) {
    return { txt: 'alíquota 0', cls: 'c2-mix-passo__badge--zero' };
  }
  return {
    txt: `−${Math.round((1 - f) * 100)}%`,
    cls: 'c2-mix-passo__badge--redutor',
  };
}

/** Passo a passo: SEMPRE fator por linha (partes do motor). */
function passosAglutHtml(pack) {
  const partes = pack.partes || [];
  if (partes.length < 1) return '';
  const fatores = new Set(partes.map((p) => String(Number(p.fatorAliquota))));
  const mostrar = partes.length >= 2
    || pack.guiaTotal
    || pack.mixRedutores
    || fatores.size >= 2;
  if (!mostrar) return '';

  const linhas = partes.map((p) => {
    const fam = p.familia ? ` · ${esc(p.familia)}` : '';
    const cen = p.cenario
      ? ' <span class="c2-mix-passo__cen">cenário</span>'
      : '';
    const badge = badgeFatorParte(p);
    const pct = p.pctEmissao != null
      ? `<span class="c2-mix-passo__pct">${fPct(p.pctEmissao)} da emissão</span>`
      : '';
    const nome = p.perfilNome
      ? `<div class="c2-mix-passo__nome">${esc(p.perfilNome)}</div>`
      : '';
    return `<div class="c2-mix-passo">
      <div class="c2-mix-passo__top">
        <span class="c2-mix-passo__lado">Anexo ${esc(p.anexo)}${cen}${fam}</span>
        <span class="c2-mix-passo__badge ${badge.cls}">${esc(badge.txt)}</span>
      </div>
      <div class="c2-mix-passo__nums">
        <span class="c2-mix-passo__fat">${fBRL(p.receitaMes)}</span>
        ${pct}
      </div>
      ${nome}
    </div>`;
  }).join('\n');

  return `<div class="c2-mix-passos">
    <div class="c2-mix-passos__tit">Neste aglutinado entra</div>
    ${linhas}
  </div>`;
}

function packTemMixFator(pack) {
  const partes = pack.partes || [];
  if (pack.mixRedutores) return true;
  if (partes.length < 2) return false;
  const fatores = new Set(partes.map((p) => String(Number(p.fatorAliquota))));
  return fatores.size >= 2;
}

function introPackHtml(pack, { introSufixo } = {}) {
  let intro;
  if (pack.guiaTotal && packTemMixFator(pack)) {
    intro = '<p class="txt"><b>Total da guia (aglutinado)</b> · cada fatia com o próprio fator. Valores <b>por mês</b>.</p>';
  } else if (pack.mixRedutores) {
    intro = '<p class="txt"><b>Mix de fatores (aglutinado)</b>. Valores <b>por mês</b>.</p>';
  } else if (pack.guiaTotal) {
    intro = '<p class="txt"><b>Total da guia (aglutinado)</b>. Valores <b>por mês</b>.</p>';
  } else {
    intro = `<p class="txt"><b>${esc(rotuloRedutor(pack))}</b>. Valores <b>por mês</b>.</p>`;
  }
  if (introSufixo) {
    intro += `<p class="txt">${introSufixo}</p>`;
  }
  return intro;
}

function criarRenderers(opts = {}) {
  const tabelaAnos = typeof opts.tabelaAnosHtml === 'function'
    ? opts.tabelaAnosHtml
    : tabelaAnosHtmlPadrao;
  const introSufixo = opts.introSufixo || '';

  function packHtml(pack, packOpts = {}) {
    const dasAliq = pack.aliquotaEfetiva != null ? fPct(pack.aliquotaEfetiva) : '—';
    const passos = passosAglutHtml(pack);
    const intro = introPackHtml(pack, { introSufixo });
    const notaAliq = packTemMixFator(pack)
      ? '<p class="txt muted">No híbrido, CBS/IBS = <b>alíquota efetiva do mix</b> (média ponderada pela receita) — cada fatia usa o próprio fator.</p>'
      : '';
    return `<div class="c2-pack">
    <div class="comp-block__t">${tituloPack(pack, packOpts)}</div>
    ${intro}
    ${passos}
    ${notaAliq}
    ${tabelaAnos(pack.anos, dasAliq)}
  </div>`;
  }

  function agruparPorAnexo(packs) {
    const ordem = [];
    const map = new Map();
    for (const p of packs || []) {
      const k = String(p.anexosLabel || p.anexo || '?');
      if (!map.has(k)) {
        map.set(k, []);
        ordem.push(k);
      }
      map.get(k).push(p);
    }
    return ordem.map((anexo) => ({ anexo, packs: map.get(anexo) }));
  }

  function cenarioCardHtml({ anexo, packs, modo }) {
    const isGuia = modo === 'guia' || (packs || []).some((p) => p.guiaTotal);
    const isCenarioAnexo = modo === 'cenario_anexo'
      || (packs || []).every((p) => p.tipo === 'cenario_anexo' || p.cenario);
    const hasMix = (packs || []).some((p) => packTemMixFator(p));
    const isMixTotal = modo === 'total' && !isCenarioAnexo;
    const soFatias = modo === 'fatias';

    let titulo;
    if (isGuia) titulo = `Total da guia · ${esc(anexo)}`;
    else if (isCenarioAnexo && !soFatias) titulo = `Total do caminho · Anexo ${esc(anexo)}`;
    else if (isMixTotal) titulo = `Total aglutinado · Anexo ${esc(anexo)}`;
    else titulo = `Anexo ${esc(anexo)}`;

    let hint;
    if (isGuia && hasMix) {
      hint = 'Guia = mercadoria + serviço. Cada linha abaixo traz o <b>próprio fator</b>. Não some com outras guias.';
    } else if (isGuia) {
      hint = 'Soma das fatias <b>desta</b> guia (mercadoria + <b>um</b> caminho de serviço). Não some com outras guias.';
    } else if (isCenarioAnexo && !soFatias) {
      hint = 'Caminho <b>alternativo</b> do DAS (mesma receita). Fator da Reforma <b>único</b> neste perfil. Não some com outros anexos.';
    } else if (hasMix || isMixTotal) {
      hint = 'Soma das fatias <b>deste</b> caminho — cada uma com seu fator. Não some com outros anexos.';
    } else {
      hint = 'Fatia do mês neste anexo.';
    }

    let badge = '';
    if (isGuia || isMixTotal) {
      badge = '<span class="c2-cenario__badge c2-cenario__badge--aglut">Aglutinado</span>';
    } else if (isCenarioAnexo && !soFatias) {
      badge = '<span class="c2-cenario__badge">Cenário</span>';
    } else if (soFatias && (packs || []).some((p) => p.cenario) && !(packs || []).some((p) => p.guiaTotal)) {
      const soCenario = (packs || []).every((p) => p.cenario);
      if (soCenario) badge = '<span class="c2-cenario__badge">Cenário</span>';
    }

    const cardClass = (isGuia || isMixTotal) ? 'c2-cenario c2-cenario--aglut' : 'c2-cenario';
    const corpo = (packs || []).map((p) => packHtml(p, { dentroCenario: true })).join('\n');
    return `<div class="${cardClass}">
    <div class="c2-cenario__top">
      <div class="c2-cenario__t">${titulo}</div>
      ${badge}
    </div>
    <p class="c2-cenario__hint">${hint}</p>
    ${corpo}
  </div>`;
  }

  function blocoAglutHtml({ cap, sub, corpo }) {
    if (!corpo) return '';
    return `<div class="c2-aglut">
    <div class="c2-aglut__cap">${cap}</div>
    <hr class="c2-aglut__rule">
    ${sub ? `<p class="c2-aglut__sub">${sub}</p>` : ''}
    ${corpo}
  </div>`;
  }

  function renderFatias(fatias, { multi } = {}) {
    if (!(fatias || []).length) return '';
    const grupos = agruparPorAnexo(fatias);
    const usarCard = multi || grupos.length > 1
      || fatias.some((p) => p.porRedutor);
    if (!usarCard) {
      return fatias.map((p) => packHtml(p)).join('\n');
    }
    return grupos.map((g) => cenarioCardHtml({
      anexo: g.anexo,
      packs: g.packs,
      modo: 'fatias',
    })).join('\n');
  }

  function renderTotais(totais, { multi, modo }) {
    const grupos = agruparPorAnexo(totais);
    const usarCard = multi || grupos.length > 1;
    if (!usarCard) {
      return totais.map((p) => packHtml(p)).join('\n');
    }
    return grupos.map((g) => cenarioCardHtml({
      anexo: g.anexo,
      packs: g.packs,
      modo: modo || 'total',
    })).join('\n');
  }

  return { packHtml, agruparPorAnexo, cenarioCardHtml, blocoAglutHtml, renderFatias, renderTotais };
}

function legendaFatos(data) {
  const f = data.fatos || {};
  const bits = [];
  if (data.gruposFator?.length >= 2) {
    const partes = data.gruposFator.map((g) => {
      const nome = g.perfilNome || 'Atividade';
      const red = Number(g.fatorAliquota) < 1
        ? `redutor −${Math.round((1 - Number(g.fatorAliquota)) * 100)}%`
        : 'alíquota cheia';
      const pct = g.pctEmissao != null ? ` · ${String(g.pctEmissao).replace('.', ',')}%` : '';
      const fam = g.familia ? ` · ${g.familia}` : '';
      return `${esc(nome)}${fam} (${red}${pct})`;
    }).join(' · ');
    bits.push(`<b>Mix de fatores</b> — ${partes}.`);
  }
  if (f.temGuiaMista || data.perfil === 'guia' || data.perfil === 'guia_mix') {
    bits.push('<b>Guia</b> — mercadoria + <b>um</b> caminho de serviço; cenários de anexo <b>não se somam</b>.');
  }
  if (!bits.length) return '';
  return `<p class="txt c2-legenda"><b>Como ler</b> — ${bits.join(' ')}</p>`;
}

function msgPendente(motivo) {
  const map = {
    sem_das: 'Sem DAS no período para simular.',
    vazio: 'Sem DAS no período para simular.',
  };
  return map[motivo] || 'Simulação deste perfil ainda em construção.';
}

function subAglut(data) {
  const f = data.fatos || {};
  if (f.temGuiaMista && f.mixFatorServico) {
    return 'Cada fatia com o <b>próprio fator</b> · cenários de anexo <b>não se somam</b>';
  }
  if (f.temGuiaMista) {
    return data.multiCenario
      ? 'Um total por caminho · mercadoria + <b>um</b> cenário de serviço · <b>não some</b> entre si'
      : 'Soma das fatias da guia (cada uma com seu fator)';
  }
  if (f.mixFatorServico) {
    return data.multiCenario
      ? 'Por cenário de anexo · cada total = fatores daquele caminho · <b>não some</b> os cenários'
      : 'Soma das fatias · cada fator da emissão';
  }
  if (data.perfil === 'cenarios_anexo') {
    const fu = data.fatorUnico || {};
    const fv = Number(fu.fatorAliquota);
    let red = 'alíquota cheia';
    if (Number.isFinite(fv) && fv < 1) {
      red = fv <= 0 ? 'alíquota zero' : `redutor −${Math.round((1 - fv) * 100)}%`;
    }
    const nome = fu.perfilNome ? ` · ${esc(fu.perfilNome)}` : '';
    return `Anexo em dúvida · fator <b>${esc(red)}</b>${nome} · cada card = um caminho · <b>não some</b>`;
  }
  return 'Um caminho · valores <b>por mês</b>';
}

function capAglut(data) {
  if (data.perfil === 'cenarios_anexo') return 'Totais por cenário';
  if (data.multiCenario || (data.packsTotais || []).length > 1) return 'Totais aglutinados';
  if (data.fatos?.temGuiaMista) return 'Total da guia (aglutinado)';
  return 'Total do mês (aglutinado)';
}

function modoTotais(data) {
  if (data.perfil === 'cenarios_anexo') return 'cenario_anexo';
  if (data.fatos?.temGuiaMista) return 'guia';
  return 'total';
}

/**
 * Corpo da casca (fatias + aglutinado + legenda) — compartilhado com C4.
 * @param {object} data — objeto simulacao (packs já preparados)
 * @param {{ tabelaAnosHtml?: Function, introSufixo?: string, legendaExtra?: string, omitLegenda?: boolean }} [opts]
 */
function renderCascaHtml(data, opts = {}) {
  if (!data || data.motivo || !data.caso) return '';

  const { renderFatias, renderTotais, blocoAglutHtml, agruparPorAnexo } = criarRenderers(opts);

  const fatias = data.packsFatias || [];
  const totais = data.packsTotais || [];
  const multi = !!data.multiCenario
    || !!data.temGuiaMista
    || agruparPorAnexo(totais).length > 1
    || agruparPorAnexo(fatias).length > 1;
  const mostrarFatias = data.perfil !== 'unico'
    && data.perfil !== 'cenarios_anexo'
    && fatias.length > 0;
  const packsAglut = data.perfil === 'cenarios_anexo'
    ? (totais.length ? totais : fatias)
    : (totais.length ? totais : fatias);

  const subBase = subAglut(data);
  const sub = opts.subAglutExtra
    ? `${subBase} · ${opts.subAglutExtra}`
    : subBase;

  const aglut = blocoAglutHtml({
    cap: capAglut(data),
    sub,
    corpo: renderTotais(packsAglut, {
      multi: multi || data.perfil === 'cenarios_anexo',
      modo: modoTotais(data),
    }),
  });

  const fatiasTit = opts.fatiasTitulo
    || '<b>Fatias</b> — pedaços do mês (cada uma com seu fator).';
  const blocoFatias = mostrarFatias
    ? `<p class="txt c2-fatias-tit">${fatiasTit}</p>
    ${renderFatias(fatias, { multi })}`
    : '';

  let legenda = '';
  if (!opts.omitLegenda) {
    if (data.gruposFator?.length >= 2
      || data.fatos?.temGuiaMista
      || data.perfil === 'guia'
      || data.perfil === 'guia_mix') {
      legenda = legendaFatos(data);
    }
  }
  if (opts.legendaExtra) {
    legenda += opts.legendaExtra;
  }

  const rodape = opts.rodape != null
    ? opts.rodape
    : '<div class="leg">Cada linha do aglutinado traz Anexo · família · R$ · <b>fator</b>. Cenários de anexo <b>não se somam</b>. Sobra = o que fica no DAS (IRPJ/CSLL/CPP + ISS/ICMS na transição).</div>';

  return `${blocoFatias}
    ${aglut}
    ${legenda}
    ${rodape}`;
}

/**
 * @param {{ simulacao?: object }} ctx
 */
function render(ctx = {}) {
  const data = ctx.simulacao;

  if (!data || data.motivo || !data.caso) {
    const nota = data?.motivo
      ? `<p class="txt muted">${esc(msgPendente(data.motivo))}</p>`
      : '<p class="txt muted">Sem dados suficientes para simular.</p>';
    return `<div class="bloco bloco-C2" data-bloco="C2">
  <div class="sec">
    <div class="c2-cap">Simulação</div>
    <hr class="c2-cap-rule">
    ${nota}
  </div>
</div>`;
  }

  return `<div class="bloco bloco-C2" data-bloco="C2">
  <div class="sec">
    <div class="c2-cap">Simulação</div>
    <hr class="c2-cap-rule">
    ${renderCascaHtml(data)}
  </div>
</div>`;
}

module.exports = {
  META,
  render,
  renderCascaHtml,
  fBRL,
  fPct,
  dinheiroMes,
  aliqHibrido,
};
