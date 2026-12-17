// ═══════════════════════════════════════════════════════════════════════════
// LEGADO V2 — CÓPIA INTEGRAL IMUTÁVEL
//
// Fonte: backend/modulos/reforma/documento-v2/blocos/C2-simulacao.js
// Remover apenas o prefixo "// " reconstitui o arquivo byte a byte.
// Não é importado, não é executado: existe para auditar a conversão.
// ═══════════════════════════════════════════════════════════════════════════
// /**
//  * Bloco C2 — Simulação (casca única, dirigida por fatos do motor).
//  * Exporta `renderCascaHtml` para C4 espelhar com crédito.
//  */
// 'use strict';
//
// const reformaReceita = require('../../reforma-receita.service');
// const { htmlSobraDetalhe } = require('../../reforma-simulacao.service');
// const { esc } = require('../tema');
//
// const META = {
//   id: 'C2',
//   titulo: 'Simulação',
//   descricao: 'Normal × híbrido — motor por fatos',
// };
//
// function fBRL(n) {
//   return `R$ ${(Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   })}`;
// }
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function fPct(n) {
//   return `${String(Number(n) || 0).replace('.', ',')}%`;
// }
//
// function dinheiroMes(custoAnual) {
//   if (custoAnual == null) return null;
//   return reformaReceita.round2(Number(custoAnual) / 12);
// }
//
// function aliqHibrido(row) {
//   if (!row || !row.hibridoDisponivel) return '';
//   const cbs = row.cbsRatePct != null ? fPct(row.cbsRatePct) : null;
//   const ibs = row.ibsRatePct != null ? fPct(row.ibsRatePct) : null;
//   const tot = row.ibsCbsRatePct != null ? fPct(row.ibsCbsRatePct) : null;
//   let base = '';
//   if (cbs != null && ibs != null) {
//     base = `CBS ${cbs} · IBS ${ibs} <span class="aliq-tot">(=${tot})</span>`;
//   } else if (tot) {
//     base = tot;
//   }
//   if (!base) return '';
//   if (row.dasSobraRatePct != null) {
//     return `${base}${htmlSobraDetalhe(row)}`;
//   }
//   return base;
// }
//
// function cellValorAliq(valorMes, aliqHtml) {
//   if (valorMes == null) {
//     return '<td class="cell-aliq-val"><span class="val">—</span></td>';
//   }
//   const aliq = aliqHtml ? `<span class="aliq">${aliqHtml}</span>` : '';
//   return `<td class="cell-aliq-val">${aliq}<span class="val">${fBRL(valorMes)}</span></td>`;
// }
//
// function tabelaAnosHtmlPadrao(anos, dasAliq) {
//   if (!anos?.length) return '';
//   const rows = anos.map((a) => {
//     const normalMes = dinheiroMes(a.custoNormal);
//     const hibMes = a.hibridoDisponivel ? dinheiroMes(a.custoHibridoAbsorve) : null;
//     const cur = a.ano === 2033 ? ' cur' : '';
//     return `<tr class="${cur}">
//       <td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>
//       ${cellValorAliq(normalMes, `DAS ${dasAliq}`)}
//       ${cellValorAliq(hibMes, aliqHibrido(a))}
//     </tr>`;
//   }).join('');
//   return `<div class="satable-wrap"><table class="satable satable--sim">
//     <thead><tr>
//       <th class="col-ano">Ano</th>
//       <th>Simples normal</th>
//       <th>Híbrido — empresa paga</th>
//     </tr></thead>
//     <tbody>${rows}</tbody>
//   </table></div>`;
// }
//
// function rotuloRedutor(pack) {
//   if (pack.mixRedutores) return 'mix de fatores (aglutinado)';
//   const f = Number(pack.fatorAliquota);
//   if (!Number.isFinite(f) || f >= 1) return 'sem redutor setorial (alíquota cheia)';
//   if (f <= 0) return 'alíquota zero';
//   const pct = Math.round((1 - f) * 100);
//   const nome = pack.perfilNome ? ` · ${pack.perfilNome}` : '';
//   return `redutor −${pct}%${nome}`;
// }
//
// function tituloPack(pack, opts = {}) {
//   const mes = pack.mesLabel ? ` · ${esc(pack.mesLabel)}` : '';
//   const rec = pack.receitaMes != null ? ` · ${fBRL2(pack.receitaMes)}` : '';
//   const cen = pack.cenario && !opts.dentroCenario ? ' (cenário)' : '';
//   const pct = pack.pctEmissao != null ? ` · ${fPct(pack.pctEmissao)} da emissão` : '';
//   const anexoNoTitulo = !opts.dentroCenario;
//   if (pack.guiaTotal) {
//     return `Simulação — total da guia ${esc(pack.anexosLabel || pack.anexo)}${cen}${mes}${rec}`;
//   }
//   if (pack.mixRedutores) {
//     const anx = anexoNoTitulo ? ` · Anexo ${esc(pack.anexo)}` : '';
//     return `Simulação — total (mix de fatores)${anx}${cen}${mes}${rec}`;
//   }
//   if (pack.porRedutor) {
//     const nome = pack.perfilNome ? `${esc(pack.perfilNome)}` : 'Fatia';
//     const anx = anexoNoTitulo ? ` · Anexo ${esc(pack.anexo)}` : '';
//     return `Simulação — ${nome}${anx}${cen}${mes}${rec}${pct}`;
//   }
//   return `Simulação — Anexo ${esc(pack.anexo)}${cen}${mes}${rec}`;
// }
//
// /** Badge curto do fator (sem repetir o nome do perfil). */
// function badgeFatorParte(p) {
//   const f = Number(p.fatorAliquota);
//   if (!Number.isFinite(f) || f >= 1) {
//     return { txt: 'sem redutor', cls: 'c2-mix-passo__badge--cheio' };
//   }
//   if (f <= 0) {
//     return { txt: 'alíquota 0', cls: 'c2-mix-passo__badge--zero' };
//   }
//   return {
//     txt: `−${Math.round((1 - f) * 100)}%`,
//     cls: 'c2-mix-passo__badge--redutor',
//   };
// }
//
// /** Passo a passo: SEMPRE fator por linha (partes do motor). */
// function passosAglutHtml(pack) {
//   const partes = pack.partes || [];
//   if (partes.length < 1) return '';
//   const fatores = new Set(partes.map((p) => String(Number(p.fatorAliquota))));
//   const mostrar = partes.length >= 2
//     || pack.guiaTotal
//     || pack.mixRedutores
//     || fatores.size >= 2;
//   if (!mostrar) return '';
//
//   const linhas = partes.map((p) => {
//     const fam = p.familia ? ` · ${esc(p.familia)}` : '';
//     const cen = p.cenario
//       ? ' <span class="c2-mix-passo__cen">cenário</span>'
//       : '';
//     const badge = badgeFatorParte(p);
//     const pct = p.pctEmissao != null
//       ? `<span class="c2-mix-passo__pct">${fPct(p.pctEmissao)} da emissão</span>`
//       : '';
//     const nome = p.perfilNome
//       ? `<div class="c2-mix-passo__nome">${esc(p.perfilNome)}</div>`
//       : '';
//     return `<div class="c2-mix-passo">
//       <div class="c2-mix-passo__top">
//         <span class="c2-mix-passo__lado">Anexo ${esc(p.anexo)}${cen}${fam}</span>
//         <span class="c2-mix-passo__badge ${badge.cls}">${esc(badge.txt)}</span>
//       </div>
//       <div class="c2-mix-passo__nums">
//         <span class="c2-mix-passo__fat">${fBRL(p.receitaMes)}</span>
//         ${pct}
//       </div>
//       ${nome}
//     </div>`;
//   }).join('\n');
//
//   return `<div class="c2-mix-passos">
//     <div class="c2-mix-passos__tit">Neste aglutinado entra</div>
//     ${linhas}
//   </div>`;
// }
//
// function packTemMixFator(pack) {
//   const partes = pack.partes || [];
//   if (pack.mixRedutores) return true;
//   if (partes.length < 2) return false;
//   const fatores = new Set(partes.map((p) => String(Number(p.fatorAliquota))));
//   return fatores.size >= 2;
// }
//
// function introPackHtml(pack, { introSufixo } = {}) {
//   let intro;
//   if (pack.guiaTotal && packTemMixFator(pack)) {
//     intro = '<p class="txt"><b>Total da guia (aglutinado)</b> · cada fatia com o próprio fator. Valores <b>por mês</b>.</p>';
//   } else if (pack.mixRedutores) {
//     intro = '<p class="txt"><b>Mix de fatores (aglutinado)</b>. Valores <b>por mês</b>.</p>';
//   } else if (pack.guiaTotal) {
//     intro = '<p class="txt"><b>Total da guia (aglutinado)</b>. Valores <b>por mês</b>.</p>';
//   } else {
//     intro = `<p class="txt"><b>${esc(rotuloRedutor(pack))}</b>. Valores <b>por mês</b>.</p>`;
//   }
//   if (introSufixo) {
//     intro += `<p class="txt">${introSufixo}</p>`;
//   }
//   return intro;
// }
//
// function criarRenderers(opts = {}) {
//   const tabelaAnos = typeof opts.tabelaAnosHtml === 'function'
//     ? opts.tabelaAnosHtml
//     : tabelaAnosHtmlPadrao;
//   const introSufixo = opts.introSufixo || '';
//
//   function packHtml(pack, packOpts = {}) {
//     const dasAliq = pack.aliquotaEfetiva != null ? fPct(pack.aliquotaEfetiva) : '—';
//     const passos = passosAglutHtml(pack);
//     const intro = introPackHtml(pack, { introSufixo });
//     const notaAliq = packTemMixFator(pack)
//       ? '<p class="txt muted">No híbrido, CBS/IBS = <b>alíquota efetiva do mix</b> (média ponderada pela receita) — cada fatia usa o próprio fator.</p>'
//       : '';
//     return `<div class="c2-pack">
//     <div class="comp-block__t">${tituloPack(pack, packOpts)}</div>
//     ${intro}
//     ${passos}
//     ${notaAliq}
//     ${tabelaAnos(pack.anos, dasAliq)}
//   </div>`;
//   }
//
//   function agruparPorAnexo(packs) {
//     const ordem = [];
//     const map = new Map();
//     for (const p of packs || []) {
//       const k = String(p.anexosLabel || p.anexo || '?');
//       if (!map.has(k)) {
//         map.set(k, []);
//         ordem.push(k);
//       }
//       map.get(k).push(p);
//     }
//     return ordem.map((anexo) => ({ anexo, packs: map.get(anexo) }));
//   }
//
//   function cenarioCardHtml({ anexo, packs, modo }) {
//     const isGuia = modo === 'guia' || (packs || []).some((p) => p.guiaTotal);
//     const isCenarioAnexo = modo === 'cenario_anexo'
//       || (packs || []).every((p) => p.tipo === 'cenario_anexo' || p.cenario);
//     const hasMix = (packs || []).some((p) => packTemMixFator(p));
//     const isMixTotal = modo === 'total' && !isCenarioAnexo;
//     const soFatias = modo === 'fatias';
//
//     let titulo;
//     if (isGuia) titulo = `Total da guia · ${esc(anexo)}`;
//     else if (isCenarioAnexo && !soFatias) titulo = `Total do caminho · Anexo ${esc(anexo)}`;
//     else if (isMixTotal) titulo = `Total aglutinado · Anexo ${esc(anexo)}`;
//     else titulo = `Anexo ${esc(anexo)}`;
//
//     let hint;
//     if (isGuia && hasMix) {
//       hint = 'Guia = mercadoria + serviço. Cada linha abaixo traz o <b>próprio fator</b>. Não some com outras guias.';
//     } else if (isGuia) {
//       hint = 'Soma das fatias <b>desta</b> guia (mercadoria + <b>um</b> caminho de serviço). Não some com outras guias.';
//     } else if (isCenarioAnexo && !soFatias) {
//       hint = 'Caminho <b>alternativo</b> do DAS (mesma receita). Fator da Reforma <b>único</b> neste perfil. Não some com outros anexos.';
//     } else if (hasMix || isMixTotal) {
//       hint = 'Soma das fatias <b>deste</b> caminho — cada uma com seu fator. Não some com outros anexos.';
//     } else {
//       hint = 'Fatia do mês neste anexo.';
//     }
//
//     let badge = '';
//     if (isGuia || isMixTotal) {
//       badge = '<span class="c2-cenario__badge c2-cenario__badge--aglut">Aglutinado</span>';
//     } else if (isCenarioAnexo && !soFatias) {
//       badge = '<span class="c2-cenario__badge">Cenário</span>';
//     } else if (soFatias && (packs || []).some((p) => p.cenario) && !(packs || []).some((p) => p.guiaTotal)) {
//       const soCenario = (packs || []).every((p) => p.cenario);
//       if (soCenario) badge = '<span class="c2-cenario__badge">Cenário</span>';
//     }
//
//     const cardClass = (isGuia || isMixTotal) ? 'c2-cenario c2-cenario--aglut' : 'c2-cenario';
//     const corpo = (packs || []).map((p) => packHtml(p, { dentroCenario: true })).join('\n');
//     return `<div class="${cardClass}">
//     <div class="c2-cenario__top">
//       <div class="c2-cenario__t">${titulo}</div>
//       ${badge}
//     </div>
//     <p class="c2-cenario__hint">${hint}</p>
//     ${corpo}
//   </div>`;
//   }
//
//   function blocoAglutHtml({ cap, sub, corpo }) {
//     if (!corpo) return '';
//     return `<div class="c2-aglut">
//     <div class="c2-aglut__cap">${cap}</div>
//     <hr class="c2-aglut__rule">
//     ${sub ? `<p class="c2-aglut__sub">${sub}</p>` : ''}
//     ${corpo}
//   </div>`;
//   }
//
//   function renderFatias(fatias, { multi } = {}) {
//     if (!(fatias || []).length) return '';
//     const grupos = agruparPorAnexo(fatias);
//     const usarCard = multi || grupos.length > 1
//       || fatias.some((p) => p.porRedutor);
//     if (!usarCard) {
//       return fatias.map((p) => packHtml(p)).join('\n');
//     }
//     return grupos.map((g) => cenarioCardHtml({
//       anexo: g.anexo,
//       packs: g.packs,
//       modo: 'fatias',
//     })).join('\n');
//   }
//
//   function renderTotais(totais, { multi, modo }) {
//     const grupos = agruparPorAnexo(totais);
//     const usarCard = multi || grupos.length > 1;
//     if (!usarCard) {
//       return totais.map((p) => packHtml(p)).join('\n');
//     }
//     return grupos.map((g) => cenarioCardHtml({
//       anexo: g.anexo,
//       packs: g.packs,
//       modo: modo || 'total',
//     })).join('\n');
//   }
//
//   return { packHtml, agruparPorAnexo, cenarioCardHtml, blocoAglutHtml, renderFatias, renderTotais };
// }
//
// function legendaFatos(data) {
//   const f = data.fatos || {};
//   const bits = [];
//   if (data.gruposFator?.length >= 2) {
//     const partes = data.gruposFator.map((g) => {
//       const nome = g.perfilNome || 'Atividade';
//       const red = Number(g.fatorAliquota) < 1
//         ? `redutor −${Math.round((1 - Number(g.fatorAliquota)) * 100)}%`
//         : 'alíquota cheia';
//       const pct = g.pctEmissao != null ? ` · ${String(g.pctEmissao).replace('.', ',')}%` : '';
//       const fam = g.familia ? ` · ${g.familia}` : '';
//       return `${esc(nome)}${fam} (${red}${pct})`;
//     }).join(' · ');
//     bits.push(`<b>Mix de fatores</b> — ${partes}.`);
//   }
//   if (f.temGuiaMista || data.perfil === 'guia' || data.perfil === 'guia_mix') {
//     bits.push('<b>Guia</b> — mercadoria + <b>um</b> caminho de serviço; cenários de anexo <b>não se somam</b>.');
//   }
//   if (!bits.length) return '';
//   return `<p class="txt c2-legenda"><b>Como ler</b> — ${bits.join(' ')}</p>`;
// }
//
// function msgPendente(motivo) {
//   const map = {
//     sem_das: 'Sem DAS no período para simular.',
//     vazio: 'Sem DAS no período para simular.',
//   };
//   return map[motivo] || 'Simulação deste perfil ainda em construção.';
// }
//
// function subAglut(data) {
//   const f = data.fatos || {};
//   if (f.temGuiaMista && f.mixFatorServico) {
//     return 'Cada fatia com o <b>próprio fator</b> · cenários de anexo <b>não se somam</b>';
//   }
//   if (f.temGuiaMista) {
//     return data.multiCenario
//       ? 'Um total por caminho · mercadoria + <b>um</b> cenário de serviço · <b>não some</b> entre si'
//       : 'Soma das fatias da guia (cada uma com seu fator)';
//   }
//   if (f.mixFatorServico) {
//     return data.multiCenario
//       ? 'Por cenário de anexo · cada total = fatores daquele caminho · <b>não some</b> os cenários'
//       : 'Soma das fatias · cada fator da emissão';
//   }
//   if (data.perfil === 'cenarios_anexo') {
//     const fu = data.fatorUnico || {};
//     const fv = Number(fu.fatorAliquota);
//     let red = 'alíquota cheia';
//     if (Number.isFinite(fv) && fv < 1) {
//       red = fv <= 0 ? 'alíquota zero' : `redutor −${Math.round((1 - fv) * 100)}%`;
//     }
//     const nome = fu.perfilNome ? ` · ${esc(fu.perfilNome)}` : '';
//     return `Anexo em dúvida · fator <b>${esc(red)}</b>${nome} · cada card = um caminho · <b>não some</b>`;
//   }
//   return 'Um caminho · valores <b>por mês</b>';
// }
//
// function capAglut(data) {
//   if (data.perfil === 'cenarios_anexo') return 'Totais por cenário';
//   if (data.multiCenario || (data.packsTotais || []).length > 1) return 'Totais aglutinados';
//   if (data.fatos?.temGuiaMista) return 'Total da guia (aglutinado)';
//   return 'Total do mês (aglutinado)';
// }
//
// function modoTotais(data) {
//   if (data.perfil === 'cenarios_anexo') return 'cenario_anexo';
//   if (data.fatos?.temGuiaMista) return 'guia';
//   return 'total';
// }
//
// /**
//  * Corpo da casca (fatias + aglutinado + legenda) — compartilhado com C4.
//  * @param {object} data — objeto simulacao (packs já preparados)
//  * @param {{ tabelaAnosHtml?: Function, introSufixo?: string, legendaExtra?: string, omitLegenda?: boolean }} [opts]
//  */
// function renderCascaHtml(data, opts = {}) {
//   if (!data || data.motivo || !data.caso) return '';
//
//   const { renderFatias, renderTotais, blocoAglutHtml, agruparPorAnexo } = criarRenderers(opts);
//
//   const fatias = data.packsFatias || [];
//   const totais = data.packsTotais || [];
//   const multi = !!data.multiCenario
//     || !!data.temGuiaMista
//     || agruparPorAnexo(totais).length > 1
//     || agruparPorAnexo(fatias).length > 1;
//   const mostrarFatias = data.perfil !== 'unico'
//     && data.perfil !== 'cenarios_anexo'
//     && fatias.length > 0;
//   const packsAglut = data.perfil === 'cenarios_anexo'
//     ? (totais.length ? totais : fatias)
//     : (totais.length ? totais : fatias);
//
//   const subBase = subAglut(data);
//   const sub = opts.subAglutExtra
//     ? `${subBase} · ${opts.subAglutExtra}`
//     : subBase;
//
//   const aglut = blocoAglutHtml({
//     cap: capAglut(data),
//     sub,
//     corpo: renderTotais(packsAglut, {
//       multi: multi || data.perfil === 'cenarios_anexo',
//       modo: modoTotais(data),
//     }),
//   });
//
//   const fatiasTit = opts.fatiasTitulo
//     || '<b>Fatias</b> — pedaços do mês (cada uma com seu fator).';
//   const blocoFatias = mostrarFatias
//     ? `<p class="txt c2-fatias-tit">${fatiasTit}</p>
//     ${renderFatias(fatias, { multi })}`
//     : '';
//
//   let legenda = '';
//   if (!opts.omitLegenda) {
//     if (data.gruposFator?.length >= 2
//       || data.fatos?.temGuiaMista
//       || data.perfil === 'guia'
//       || data.perfil === 'guia_mix') {
//       legenda = legendaFatos(data);
//     }
//   }
//   if (opts.legendaExtra) {
//     legenda += opts.legendaExtra;
//   }
//
//   const rodape = opts.rodape != null
//     ? opts.rodape
//     : '<div class="leg">Cada linha do aglutinado traz Anexo · família · R$ · <b>fator</b>. Cenários de anexo <b>não se somam</b>. Sobra = o que fica no DAS (IRPJ/CSLL/CPP + ISS/ICMS na transição).</div>';
//
//   return `${blocoFatias}
//     ${aglut}
//     ${legenda}
//     ${rodape}`;
// }
//
// /**
//  * @param {{ simulacao?: object }} ctx
//  */
// function render(ctx = {}) {
//   const data = ctx.simulacao;
//
//   if (!data || data.motivo || !data.caso) {
//     const nota = data?.motivo
//       ? `<p class="txt muted">${esc(msgPendente(data.motivo))}</p>`
//       : '<p class="txt muted">Sem dados suficientes para simular.</p>';
//     return `<div class="bloco bloco-C2" data-bloco="C2">
//   <div class="sec">
//     <div class="c2-cap">Simulação</div>
//     <hr class="c2-cap-rule">
//     ${nota}
//   </div>
// </div>`;
//   }
//
//   return `<div class="bloco bloco-C2" data-bloco="C2">
//   <div class="sec">
//     <div class="c2-cap">Simulação</div>
//     <hr class="c2-cap-rule">
//     ${renderCascaHtml(data)}
//   </div>
// </div>`;
// }
//
// module.exports = {
//   META,
//   render,
//   renderCascaHtml,
//   fBRL,
//   fPct,
//   dinheiroMes,
//   aliqHibrido,
// };

/* ═══════════════════════════════════════════════════════════════════════════
   V3 ATIVA — única região executada.

   Bloco C2 — Simulação: Simples normal × híbrido, ano a ano. Casca única,
   dirigida pelos fatos que o `simulacao-v3.js` monta. Exporta `renderCascaHtml`
   para o C4 espelhar com crédito.

   O QUE MUDOU EM RELAÇÃO À 2.001

   Fonte. A 2.001 recebia `ctx.simulacao` de `simulacao-motor-v2`, que lia
   `emissaoCnae.linhas[].fatorAliquota` — a emissão já vinha com o fator colado.
   Aqui `ctx.simulacao` vem de `simulacao-v3`, que amarra o fator pelo CNAE de
   referência da linha até o card do `enquadramento-legal-v3`: mesma conclusão,
   origem rastreável.

   Fator em dúvida. Decisão registrada (23/08/2026): **como na 2.001** — o fator sai
   mesmo com o enquadramento em dúvida, e o selo acompanha. É a mesma doutrina
   que o C0E segue. A alternativa (usar o estado do Motor
   V3, que devolveria fator nulo para `condicionado`) está no §7.8 de
   `modulos/reforma-motor-v3.md`, para quando for a hora.

   Aritmética. `reforma-simulacao.service` continua sendo a fonte do cálculo da
   transição: ele não classifica nada — zero menção a CNAE, NCM ou catálogo — e lê
   os mesmos dois arquivos de parâmetro que a V3 já lê. Duplicá-lo criaria duas
   verdades sobre o mesmo cronograma legal.

   Apresentação. HTML e classes preservados da 2.001; a raiz troca `bloco` por
   `rt3-bloco`, e o CSS que lá morava no montador e no `documento.css` passa a
   morar aqui, em `css()`.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const reformaReceita = require('../../reforma-receita.service');
const { htmlSobraDetalhe } = require('../../reforma-simulacao.service');
const { esc } = require('../tema-v3');

const META = {
  id: 'C2',
  titulo: 'Simulação',
  descricao: 'Normal × híbrido — motor por fatos',
  regimes: ['simples'],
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

function tabelaAnosCondicionalHtml(packCom, packSem, dasAliq) {
  const semPorAno = new Map((packSem?.anos || []).map((linha) => [linha.ano, linha]));
  const rows = (packCom?.anos || []).map((com) => {
    const sem = semPorAno.get(com.ano) || {};
    const cur = com.ano === 2033 ? ' cur' : '';
    return `<tr class="${cur}">
      <td class="col-ano"><b>${com.ano}</b> <span class="fase">${esc(com.fase || sem.fase || '')}</span></td>
      ${cellValorAliq(dinheiroMes(com.custoNormal), `DAS ${dasAliq}`)}
      ${cellValorAliq(com.hibridoDisponivel ? dinheiroMes(com.custoHibridoAbsorve) : null, aliqHibrido(com))}
      ${cellValorAliq(sem.hibridoDisponivel ? dinheiroMes(sem.custoHibridoAbsorve) : null, aliqHibrido(sem))}
    </tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim satable--sim-cond">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      <th>Com hipótese jurídica</th>
      <th>Sem hipótese jurídica</th>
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
  const nome = pack.perfilNome ? ` · ${rotuloFiscalPublico(pack.perfilNome)}` : '';
  return `redutor −${pct}%${nome}`;
}

/**
 * Converte chaves técnicas do motor em texto de apresentação.
 * O valor original permanece intacto no JSON; somente Tela/PDF recebem o rótulo humano.
 */
function rotuloFiscalPublico(valor) {
  const bruto = String(valor || '').trim();
  if (!bruto) return '';
  const chave = bruto.toLowerCase().replace(/[\s-]+/g, '_');
  const conhecidos = {
    sem_redutor: 'Sem redutor setorial',
    sem_redutor_atividade: 'Sem redutor setorial',
    tratamento_fiscal_sem_redutor_atividade: 'Sem redutor setorial',
    sem_tratamento_especifico_identificado: 'Sem tratamento específico identificado',
    sem_vinculo_auditado: 'Sem vínculo auditado',
  };
  if (conhecidos[chave]) return conhecidos[chave];
  if (/^tratamento_fiscal_\d+$/.test(chave)) {
    return `Tratamento do art. ${chave.match(/\d+$/)[0]}`;
  }
  return bruto.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

function mesPublico(valor) {
  const s = String(valor || '').trim();
  const m = s.match(/^(\d{4})[-/]?(\d{2})$/);
  return m ? `${m[2]}/${m[1]}` : s;
}

function tituloParcelaPublico(item) {
  const camada = String(item?.camada || '');
  const artigo = String(item?.artigo || item?.perfilId || '').replace(/_/g, ' ').trim();
  const art = /^\d+$/.test(artigo) ? ` — art. ${artigo}` : '';
  const perfilPublico = rotuloFiscalPublico(item?.perfilNome);
  if (!camada && perfilPublico === 'Sem vínculo auditado') return perfilPublico;
  if (!camada && perfilPublico === 'Sem tratamento específico identificado') return perfilPublico;
  if (camada === 'regime_especifico_da_operacao') {
    return artigo === '273'
      ? 'Receita do regime de bares e restaurantes — art. 273'
      : `Receita de regime específico da operação${art}`;
  }
  if (camada === 'reducao_por_item_servico_ou_destinatario') {
    const origens = new Set((item?.origens || []).map((v) => String(v).toLowerCase()));
    if (origens.has('ncm')) return `Receita com redutor por NCM/produto${art}`;
    if (origens.has('nbs')) return `Receita com redutor por NBS${art}`;
    if (origens.has('codigo_servico') || origens.has('item_lc116')) {
      return `Receita com redutor por código de serviço${art}`;
    }
    if (origens.has('cnae') || origens.has('cnae_nota') || origens.has('cnae_estabelecimento')) {
      return `Receita com redutor pela atividade/CNAE${art}`;
    }
    return item?.familia === 'mercadoria'
      ? `Receita com redutor por item/produto${art}`
      : `Receita com redutor por serviço ou operação${art}`;
  }
  if (camada === 'imunidade_ou_aliquota_zero') {
    return `Receita com imunidade ou alíquota zero${art}`;
  }
  if (camada === 'regra_geral_residual' || Number(item?.fatorAliquota) >= 1) {
    return 'Receita pela regra geral — sem redutor';
  }
  return rotuloFiscalPublico(item?.perfilNome) || 'Fatia da emissão';
}

/** Título curto para o cabeçalho; a explicação completa fica no card da fatia. */
function tituloParcelaCurto(item) {
  const camada = String(item?.camada || '');
  const artigo = String(item?.artigo || item?.perfilId || '').replace(/_/g, ' ').trim();
  const art = /^\d+$/.test(artigo) ? ` · art. ${artigo}` : '';
  const fator = Number(item?.fatorAliquota);
  const origens = new Set((item?.origens || []).map((v) => String(v).toLowerCase()));
  const perfilPublico = rotuloFiscalPublico(item?.perfilNome);
  if (item?.modoCondicao === 'sem-condicao') return `Regra geral · hipótese não aplicada${art}`;
  if (!camada && perfilPublico === 'Sem vínculo auditado') return perfilPublico;
  if (!camada && perfilPublico === 'Sem tratamento específico identificado') return perfilPublico;
  if (camada === 'regime_especifico_da_operacao') {
    return artigo === '273' ? 'Bares e restaurantes · art. 273' : `Regime específico${art}`;
  }
  if (camada === 'imunidade_ou_aliquota_zero' || (Number.isFinite(fator) && fator <= 0)) {
    return `Alíquota zero${art}`;
  }
  if (camada === 'reducao_por_item_servico_ou_destinatario') {
    const pct = Number.isFinite(fator) ? `Redutor de ${Math.round((1 - fator) * 100)}%` : 'Redutor';
    if (origens.has('ncm')) return `${pct} por NCM/produto${art}`;
    if (origens.has('nbs')) return `${pct} por NBS/serviço${art}`;
    if (origens.has('codigo_servico') || origens.has('item_lc116')) return `${pct} por código de serviço${art}`;
    if (origens.has('cnae') || origens.has('cnae_nota') || origens.has('cnae_estabelecimento')) {
      return `${pct} pela atividade/CNAE${art}`;
    }
    return `${pct}${art}`;
  }
  if (camada === 'regra_geral_residual' || fator >= 1) return 'Regra geral · sem redutor';
  return perfilPublico || 'Fatia da emissão';
}

/** Destaca somente a redução percentual; o restante continua como título legível. */
function tituloParcelaComBadgeHtml(item) {
  const titulo = tituloParcelaCurto(item);
  const fator = Number(item?.fatorAliquota);
  if (!Number.isFinite(fator) || fator <= 0 || fator >= 1) return esc(titulo);
  const percentual = Math.round((1 - fator) * 100);
  const restante = titulo.replace(/^Redutor de\s+\d+(?:[.,]\d+)?%\s*/i, '').trim();
  return `<span class="c2-pack__redutor-badge">−${percentual}%</span>${restante
    ? `<span class="c2-pack__titulo-texto">${esc(restante)}</span>`
    : ''}`;
}

function motivoParcelaPublico(item) {
  const artigo = String(item?.artigo || item?.perfilId || '').replace(/_/g, ' ').trim();
  const art = /^\d+$/.test(artigo) ? ` · art. ${artigo}` : '';
  const camada = String(item?.camada || '');
  const origens = new Set((item?.origens || []).map((v) => String(v).toLowerCase()));
  if (camada === 'regime_especifico_da_operacao') return `Regime específico da operação${art}`;
  if (camada === 'imunidade_ou_aliquota_zero') {
    if (origens.has('ncm')) return `NCM/produto com alíquota zero${art}`;
    if (origens.has('nbs')) return `NBS/serviço com alíquota zero${art}`;
    return `Operação com alíquota zero${art}`;
  }
  if (camada === 'reducao_por_item_servico_ou_destinatario') {
    if (origens.has('ncm')) return `NCM/produto previsto na redução${art}`;
    if (origens.has('nbs')) return `NBS/serviço previsto na redução${art}`;
    if (origens.has('codigo_servico') || origens.has('item_lc116')) {
      return `Código de serviço previsto na redução${art}`;
    }
    if (origens.has('cnae') || origens.has('cnae_nota') || origens.has('cnae_estabelecimento')) {
      return `Atividade/CNAE enquadrada na redução${art}`;
    }
    return `Item, serviço ou destinatário previsto na redução${art}`;
  }
  if (camada === 'regra_geral_residual' || Number(item?.fatorAliquota) >= 1) {
    return 'Regra geral · sem tratamento específico';
  }
  return tituloParcelaPublico(item);
}

function evidenciasParcelaHtml(item) {
  const motivo = esc(motivoParcelaPublico(item));
  const itens = (item?.itensPrincipais || []).slice(0, 5).map((valor) => esc(valor)).join(' · ');
  const condicoes = (item?.condicoesJuridicas || []).slice(0, 3)
    .map((condicao) => esc(condicao?.texto || '')).filter(Boolean);
  return `<div class="c2-mix-passo__evidencias">
    <div><b>Motivo</b><span>${motivo}</span></div>
    ${itens ? `<div><b>Principais itens</b><span>${itens}</span></div>` : ''}
    ${condicoes.length ? `<div class="c2-mix-passo__condicao"><b>Condição da hipótese</b><span>${condicoes.join(' · ')}</span></div>` : ''}
  </div>`;
}

function composicaoFiscalHtml(item) {
  const codigos = item?.codigosFiscais || [];
  if (!codigos.length || item?.guiaTotal || item?.mixRedutores) return '';
  const fontes = [...new Set(codigos.map((codigo) => String(codigo?.fonte || '').trim()).filter(Boolean))];
  const tituloCodigo = fontes.length === 1 ? fontes[0] : 'Código fiscal';
  const temDescricaoOficial = codigos.some((codigo) => String(codigo?.descricaoOficial || '').trim());
  const motivo = esc(motivoParcelaPublico(item));
  const condicoes = (item?.condicoesJuridicas || []).slice(0, 3)
    .map((condicao) => esc(condicao?.texto || '')).filter(Boolean);
  const limite = 8;
  const exibidos = codigos.slice(0, limite);
  const restantes = Math.max(0, codigos.length - exibidos.length);
  const artigo = String(item?.artigo || item?.perfilId || '').replace(/\D/g, '');
  const hrefArtigo = artigo
    ? `/leitor-lei?lei=lc-214-2025&amp;art=${encodeURIComponent(artigo)}`
    : '';
  const linhas = exibidos.map((codigo) => {
    const descricoes = (codigo.descricoes || []).slice(0, 3).map((valor) => esc(valor)).join(' · ');
    const nome = codigo.descricaoOficial ? esc(codigo.descricaoOficial) : '—';
    const pct = codigo.pctFatia != null ? fPct(codigo.pctFatia) : '—';
    const codigoHtml = hrefArtigo
      ? `<a class="c2-fiscal__codigo-link" href="${hrefArtigo}" target="_blank" rel="noopener noreferrer" title="Abrir o art. ${esc(artigo)} no Leitor de Lei">${esc(codigo.codigo)}</a>`
      : esc(codigo.codigo);
    return `<tr>
      <td class="c2-fiscal__codigo">${codigoHtml}</td>
      ${temDescricaoOficial ? `<td class="c2-fiscal__oficial">${nome}</td>` : ''}
      <td class="c2-fiscal__valor">${fBRL(codigo.receita)}</td>
      <td class="c2-fiscal__pct">${pct}</td>
      <td class="c2-fiscal__notas">${descricoes || '—'}</td>
    </tr>`;
  }).join('');
  const notaRestantes = restantes
    ? `<div class="c2-fiscal__restantes">+ ${restantes} código(s) permanecem no detalhamento fiscal completo.</div>`
    : '';
  return `<div class="c2-fiscal">
    <div class="c2-fiscal__cabecalho">
      <div class="c2-fiscal__titulo">Composição fiscal desta fatia</div>
      <div class="c2-fiscal__motivo"><b>Motivo</b><span>${motivo}</span></div>
      ${condicoes.length ? `<div class="c2-fiscal__condicao"><b>Condição da hipótese</b><span>${condicoes.join(' · ')}</span></div>` : ''}
    </div>
    <div class="satable-wrap c2-fiscal__tabela-wrap"><table class="satable c2-fiscal__tabela${temDescricaoOficial ? '' : ' c2-fiscal__tabela--sem-descricao'}">
      <thead><tr><th>${esc(tituloCodigo)}</th>${temDescricaoOficial ? '<th>Descrição oficial</th>' : ''}<th>Receita</th><th>% da fatia</th><th>Descrições encontradas nas notas</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
    ${notaRestantes}
  </div>`;
}

function tituloPack(pack, opts = {}) {
  const mes = pack.mesLabel ? ` · ${esc(mesPublico(pack.mesLabel))}` : '';
  const rec = pack.receitaMes != null ? ` · ${fBRL2(pack.receitaMes)}` : '';
  const cen = pack.cenario && !opts.dentroCenario ? ' (cenário)' : '';
  const pct = pack.pctEmissao != null ? ` · ${fPct(pack.pctEmissao)} da emissão` : '';
  const anexoNoTitulo = !opts.dentroCenario;
  const hipotese = opts.comparacaoCondicional ? '' : pack?.modoCondicao === 'com-condicao'
    ? 'Com a hipótese jurídica'
    : pack?.modoCondicao === 'sem-condicao'
      ? 'Sem a hipótese jurídica' : '';
  const hipoteseTotal = pack?.cenarioCondicional?.rotulo || '';
  const metaCurta = () => [
    hipotese,
    anexoNoTitulo ? `Anexo ${esc(pack.anexo)}` : '',
    pack.cenario && !opts.dentroCenario ? 'cenário' : '',
    pack.mesLabel ? esc(mesPublico(pack.mesLabel)) : '',
    pack.receitaMes != null ? fBRL2(pack.receitaMes) : '',
    pack.pctEmissao != null ? `${fPct(pack.pctEmissao)} da emissão` : '',
  ].filter(Boolean).join(' · ');
  if (pack.guiaTotal) {
    return `Simulação — total da guia ${esc(pack.anexosLabel || pack.anexo)}${cen}${mes}${rec}${hipoteseTotal ? ` · ${esc(hipoteseTotal)}` : ''}`;
  }
  if (pack.mixRedutores) {
    const anx = anexoNoTitulo ? ` · Anexo ${esc(pack.anexo)}` : '';
    return `Simulação — total (mix de fatores)${anx}${cen}${mes}${rec}${hipoteseTotal ? ` · ${esc(hipoteseTotal)}` : ''}`;
  }
  if (pack.porRedutor) {
    const nome = tituloParcelaComBadgeHtml(pack);
    return `<span class="c2-pack__titulo-principal">${nome}</span><span class="c2-pack__meta">${metaCurta()}</span>`;
  }
  if (pack.camada) {
    const nome = tituloParcelaComBadgeHtml(pack);
    return `<span class="c2-pack__titulo-principal">${nome}</span><span class="c2-pack__meta">${metaCurta()}</span>`;
  }
  return `Simulação — Anexo ${esc(pack.anexo)}${cen}${mes}${rec}${hipoteseTotal ? ` · ${esc(hipoteseTotal)}` : ''}`;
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

function observacaoCompactaHtml(conteudo) {
  if (!conteudo) return '';
  return `<div class="c2-observacao">
    <span class="c2-observacao__badge">Observação</span>
    <span class="c2-observacao__texto">${conteudo}</span>
  </div>`;
}

/** Passo a passo: SEMPRE fator por linha (partes do motor). */
function passosAglutHtml(pack, { incluirNotaMix = false } = {}) {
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
    return `<div class="c2-mix-passo">
      <div class="c2-mix-passo__top">
        <span class="c2-mix-passo__lado">Anexo ${esc(p.anexo)}${cen}${fam}</span>
        <span class="c2-mix-passo__badge ${badge.cls}">${esc(badge.txt)}</span>
      </div>
      <div class="c2-mix-passo__nums">
        <span class="c2-mix-passo__fat">${fBRL(p.receitaMes)}</span>
        ${pct}
      </div>
      ${evidenciasParcelaHtml(p)}
    </div>`;
  }).join('\n');

  const notaMix = incluirNotaMix && packTemMixFator(pack)
    ? observacaoCompactaHtml('No híbrido, CBS/IBS usa a <b>alíquota efetiva do mix</b>, ponderada pela receita; cada fatia mantém o próprio fator.')
    : '';

  return `<div class="c2-mix-passos">
    <div class="c2-mix-passos__tit">Neste aglutinado entra</div>
    ${linhas}
    ${notaMix}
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
  } else if (pack.porRedutor || pack.camada) {
    intro = '';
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
  const tabelaAnosCondicional = typeof opts.tabelaAnosCondicionalHtml === 'function'
    ? opts.tabelaAnosCondicionalHtml
    : tabelaAnosCondicionalHtml;
  const introSufixo = opts.introSufixo || '';
  const renderPrincipalC2 = !opts.tabelaAnosHtml && !introSufixo;
  const combinarCondicionais = renderPrincipalC2
    || typeof opts.tabelaAnosCondicionalHtml === 'function';

  function chaveCondicional(pack) {
    const codigos = (pack?.codigosFiscais || [])
      .map((codigo) => `${codigo.fonte || ''}:${codigo.codigo || ''}:${codigo.receitaCentavos || ''}`)
      .join('|');
    return [pack?.anexo, pack?.familia, pack?.artigo, pack?.camada,
      pack?.receitaMes, pack?.pctEmissao, codigos].join('::');
  }

  function chavePackComum(pack) {
    const anos = (pack?.anos || []).map((linha) => [linha.ano, linha.custoNormal,
      linha.custoHibridoAbsorve, linha.custoHibridoSemCredito].join(':')).join('|');
    return [chaveCondicional(pack), pack?.fatorAliquota, pack?.perfilId, pack?.status,
      pack?.dasMes, anos].join('::');
  }

  function packHtml(pack, packOpts = {}) {
    const dasAliq = pack.aliquotaEfetiva != null ? fPct(pack.aliquotaEfetiva) : '—';
    const passos = passosAglutHtml(pack, { incluirNotaMix: renderPrincipalC2 });
    const composicaoFiscal = !passos ? composicaoFiscalHtml(pack) : '';
    const evidenciaCondicional = !passos && !composicaoFiscal && (pack?.condicoesJuridicas || []).length
      ? evidenciasParcelaHtml(pack) : '';
    const intro = introPackHtml(pack, { introSufixo });
    const classeFechamento = packOpts.temProximo ? ' c2-pack--tem-proximo' : '';
    return `<div class="c2-pack${classeFechamento}">
    <div class="c2-pack__head">
      <div class="comp-block__t c2-pack__t">${tituloPack(pack, packOpts)}</div>
      <hr class="c2-pack__rule">
    </div>
    ${intro}
    ${passos}
    ${composicaoFiscal}
    ${evidenciaCondicional}
    ${tabelaAnos(pack.anos, dasAliq)}
  </div>`;
  }

  function packCondicionalHtml(packCom, packSem, packOpts = {}) {
    const base = packCom || packSem;
    const dasAliq = base?.aliquotaEfetiva != null ? fPct(base.aliquotaEfetiva) : '—';
    const passos = passosAglutHtml(base, { incluirNotaMix: renderPrincipalC2 });
    const composicaoFiscal = !passos ? composicaoFiscalHtml(base) : '';
    const evidencia = !passos && !composicaoFiscal && (base?.condicoesJuridicas || []).length
      ? evidenciasParcelaHtml(base) : '';
    const classeFechamento = packOpts.temProximo ? ' c2-pack--tem-proximo' : '';
    return `<div class="c2-pack c2-pack--comparativo${classeFechamento}">
      <div class="c2-pack__head">
        <div class="comp-block__t c2-pack__t">${tituloPack(base, { ...packOpts, comparacaoCondicional: true })}</div>
        <hr class="c2-pack__rule">
      </div>
      ${passos}
      ${composicaoFiscal}
      ${evidencia}
      ${tabelaAnosCondicional(packCom, packSem, dasAliq)}
    </div>`;
  }

  function renderListaPacks(packs, packOpts = {}) {
    const lista = packs || [];
    const consumidos = new Set();
    const comunsVistos = new Set();
    const unidades = [];
    for (let indice = 0; indice < lista.length; indice += 1) {
      if (consumidos.has(indice)) continue;
      const pack = lista[indice];
      if (combinarCondicionais && pack?.cenarioCondicional && pack?.modoCondicao) {
        const chave = chaveCondicional(pack);
        const parIndice = lista.findIndex((candidato, posicao) => posicao !== indice
          && !consumidos.has(posicao)
          && candidato?.cenarioCondicional
          && candidato?.modoCondicao
          && candidato.modoCondicao !== pack.modoCondicao
          && chaveCondicional(candidato) === chave);
        if (parIndice >= 0) {
          consumidos.add(indice);
          consumidos.add(parIndice);
          const par = lista[parIndice];
          unidades.push({ tipo: 'condicional', com: pack.modoCondicao === 'com-condicao' ? pack : par,
            sem: pack.modoCondicao === 'sem-condicao' ? pack : par });
          continue;
        }
      }
      if (combinarCondicionais && !pack?.cenarioCondicional) {
        const chaveComum = chavePackComum(pack);
        if (comunsVistos.has(chaveComum)) {
          consumidos.add(indice);
          continue;
        }
        comunsVistos.add(chaveComum);
      }
      consumidos.add(indice);
      unidades.push({ tipo: 'normal', pack });
    }
    return unidades.map((unidade, indice) => {
      const opcoes = { ...packOpts, temProximo: indice < unidades.length - 1 };
      return unidade.tipo === 'condicional'
        ? packCondicionalHtml(unidade.com, unidade.sem, opcoes)
        : packHtml(unidade.pack, opcoes);
    }).join('\n');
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
    const corpo = renderListaPacks(packs, { dentroCenario: true });
    return `<div class="${cardClass}">
    <div class="c2-cenario__top">
      <div class="c2-cenario__t">${titulo}</div>
      ${badge}
    </div>
    <p class="c2-cenario__hint">${hint}</p>
    ${corpo}
  </div>`;
  }

  function blocoAglutHtml({ cap, sub, corpo, observacoes = '' }) {
    if (!corpo) return '';
    return `<div class="c2-aglut">
    <div class="c2-aglut__cap">${cap}</div>
    <hr class="c2-aglut__rule">
    ${sub ? `<p class="c2-aglut__sub">${sub}</p>` : ''}
    ${corpo}
    ${observacoes}
  </div>`;
  }

  function renderFatias(fatias, { multi } = {}) {
    if (!(fatias || []).length) return '';
    const grupos = agruparPorAnexo(fatias);
    const usarCard = multi || grupos.length > 1
      || fatias.some((p) => p.porRedutor);
    if (!usarCard) {
      return renderListaPacks(fatias);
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
      return renderListaPacks(totais);
    }
    return grupos.map((g) => cenarioCardHtml({
      anexo: g.anexo,
      packs: g.packs,
      modo: modo || 'total',
    })).join('\n');
  }

  return { packHtml, packCondicionalHtml, agruparPorAnexo, cenarioCardHtml,
    blocoAglutHtml, renderFatias, renderTotais };
}

function legendaFatos(data) {
  const f = data.fatos || {};
  const bits = [];
  /* O motivo de cada fator fica dentro de “Neste aglutinado entra”. Repeti-lo aqui
     produzia uma legenda longa, distante da parcela que ela explicava. */
  if (f.temGuiaMista || data.perfil === 'guia' || data.perfil === 'guia_mix') {
    bits.push('<b>Guia</b> — mercadoria + <b>um</b> caminho de serviço; cenários de anexo <b>não se somam</b>.');
  }
  if (!bits.length) return '';
  return `<p class="txt c2-legenda"><b>Como ler</b> — ${bits.join(' ')}</p>`;
}

function msgPendente(motivo) {
  if (/sem faturamento/i.test(String(motivo || ''))) {
    return 'Sem faturamento documental no período para realizar a simulação.';
  }
  const map = {
    sem_das: 'Sem DAS no período para simular.',
    vazio: 'Sem DAS no período para simular.',
    receita_sem_referencia: 'Simulação pendente: existe receita sem vínculo com uma atividade auditada.',
    fator_sem_referencia: 'Simulação pendente: não foi possível ligar a receita ao enquadramento auditado.',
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
    const nome = fu.perfilNome ? ` · ${esc(rotuloFiscalPublico(fu.perfilNome))}` : '';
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
 * @param {{ tabelaAnosHtml?: Function, tabelaAnosCondicionalHtml?: Function, introSufixo?: string, legendaExtra?: string, omitLegenda?: boolean }} [opts]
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

  const integrarObservacoes = opts.rodape == null;
  const legendaConteudo = legenda
    .replace(/^<p class="txt c2-legenda">/, '')
    .replace(/<\/p>$/, '');
  const observacoes = integrarObservacoes
    ? `${observacaoCompactaHtml(legendaConteudo)}
       ${observacaoCompactaHtml('Cada linha traz Anexo · família · valor · fator. Cenários de anexo <b>não se somam</b>. Sobra é o que permanece no DAS (IRPJ/CSLL/CPP + ISS/ICMS na transição).')}`
    : '';

  const aglut = blocoAglutHtml({
    cap: capAglut(data),
    sub,
    corpo: renderTotais(packsAglut, {
      multi: multi || data.perfil === 'cenarios_anexo',
      modo: modoTotais(data),
    }),
    observacoes,
  });

  return `${blocoFatias}
    ${aglut}
    ${integrarObservacoes ? '' : `${legenda}${rodape}`}`;
}

function tituloFaixa(texto) {
  return '<div class="sec-h c2-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function corpoSimulacao(data) {
  if (!data || data.motivo || !data.caso) {
    return data?.motivo
      ? `<p class="txt muted">${esc(msgPendente(data.motivo))}</p>`
      : '<p class="txt muted">Sem dados suficientes para simular.</p>';
  }
  return renderCascaHtml(data);
}

/**
 * @param {{ simulacao?: object }} ctx
 */
function render(ctx = {}) {
  const cabeca = `<div class="rt3-bloco bloco-C2" data-bloco="C2">
  <div class="sec">
    <div class="rt3-cap c2-cap">Simulação</div>
    <hr class="rt3-cap-rule c2-cap-rule">`;
  if (ctx.simulacaoPessoaJuridica) {
    return cabeca
      + tituloFaixa('Pessoa jurídica') + corpoSimulacao(ctx.simulacaoPessoaJuridica)
      + '<div class="leg c2-legenda">A simulação da pessoa jurídica usa o DAS e a alíquota do RBT12 somado sobre a receita do mês das duas pastas. As fatias por redutor permanecem no mix de fatores.</div>'
      + '</div></div>';
  }
  return cabeca + corpoSimulacao(ctx.simulacao) + '</div></div>';
}


/**
 * CSS do bloco, no próprio bloco.
 *
 * A 2.001 dividia isto entre o montador dela e o `documento.css`. Na V3 cada bloco
 * carrega o próprio CSS, e `montar.cssDosBlocos()` recolhe. Sem isto, a coluna de ano
 * e a célula de alíquota+valor saíam coladas no PDF.
 *
 * Regras trazidas da 2.001 com o seletor recortado para este bloco: lá uma regra só
 * atendia vários blocos, e copiar o seletor inteiro traria estilo que não é deste.
 */
function css() {
  return `.bloco-C2 .c2-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C2 .c2-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}
.bloco-C2 .c2-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}
.bloco-C2 .c2-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}
.bloco-C2 .c2-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-C2 .c2-aglut{margin:8px 0 0;text-align:center}
.bloco-C2 .c2-fatias-tit{margin:0 0 6px;text-align:left}
.bloco-C2 .c2-legenda{margin:8px 0 0;font-size:9.5px;text-align:left}
.bloco-C2 .c2-aglut__cap{margin:0 0 6px;font-size:15px;line-height:1.25;font-weight:800;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C2 .c2-aglut__rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 10px;width:min(200px,50%)}
.bloco-C2 .c2-aglut__sub{margin:0 0 10px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473);text-align:center}
.bloco-C2 .c2-pack{margin-top:22px;padding:10px 11px 12px;border:1px solid #d8e0ea;border-left:3px solid var(--brand,#2f7db7);border-radius:7px;background:rgba(255,255,255,.42);text-align:left}
.bloco-C2 .c2-pack:first-of-type{margin-top:8px}
.bloco-C2 .c2-pack__head{margin:0 0 12px;padding:8px 10px;border:1px solid #dde3ea;border-radius:6px;background:#f7f9fb;text-align:center;break-after:avoid;page-break-after:avoid}
.bloco-C2 .c2-pack__t{margin:0;font-size:11px;line-height:1.35;text-align:center;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C2 .c2-pack__rule{display:none}
.bloco-C2 .c2-cenario{margin:14px 0 0;padding:10px 12px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd;text-align:left}
.bloco-C2 .c2-cenario__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px;flex-wrap:wrap}
.bloco-C2 .c2-cenario__t{font-size:11px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-C2 .c2-cenario__badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;white-space:nowrap}
.bloco-C2 .c2-cenario__hint{margin:0 0 6px;font-size:9.5px;line-height:1.4;color:var(--muted,#5a6473)}
.bloco-C2 .c2-cenario .c2-pack{margin-top:18px}
.bloco-C2 .c2-cenario__hint + .c2-pack{margin-top:6px}
.bloco-C2 .c2-pack--tem-proximo{margin-bottom:18px}
.bloco-C2 .c2-aglut .c2-cenario,.bloco-C2 .c2-aglut .c2-pack{text-align:left}
.bloco-C2 .c2-cenario--aglut{border-color:#c6a23a;background:#fffdf6}
.bloco-C2 .c2-cenario__badge--aglut{color:#fff;background:var(--gold,#c6a23a);border-color:var(--gold,#c6a23a)}
.bloco-C2 .c2-mix-passos{margin:6px 0 10px;padding:8px 10px;border:1px solid #e8e4d4;border-radius:6px;background:#fff}
.bloco-C2 .c2-mix-passos__tit{font-size:9px;font-weight:800;color:var(--muted,#5a6473);margin:0 0 8px;text-transform:uppercase;letter-spacing:.25px}
.bloco-C2 .c2-mix-passo{margin:0 0 7px;padding:8px 9px;border:1px solid #dde3ea;border-radius:6px;background:rgba(255,255,255,.035)}
.bloco-C2 .c2-mix-passo:last-child{margin-bottom:0}
.bloco-C2 .c2-mix-passo__top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 3px}
.bloco-C2 .c2-mix-passo__lado{font-size:10px;font-weight:800;color:var(--ink,#1f2733);line-height:1.3}
.bloco-C2 .c2-mix-passo__cen{display:inline-block;margin-left:4px;font-size:7px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a;border-radius:3px;padding:1px 5px;vertical-align:middle;line-height:1.2}
.bloco-C2 .c2-mix-passo__badge{flex:0 0 auto;display:inline-block;font-size:7.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25;white-space:nowrap}
.bloco-C2 .c2-mix-passo__badge--redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-C2 .c2-mix-passo__badge--cheio{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-C2 .c2-mix-passo__badge--zero{color:#5a6473;background:#eef1f4;border:1px solid #c4ccd6}
.bloco-C2 .c2-mix-passo__nums{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;font-size:10px;line-height:1.35;margin:0 0 2px}
.bloco-C2 .c2-mix-passo__fat{font-weight:800;font-variant-numeric:tabular-nums;color:var(--ink,#1f2733)}
.bloco-C2 .c2-mix-passo__pct{font-size:9px;font-weight:600;color:var(--muted,#5a6473)}
.bloco-C2 .c2-mix-passo__nome{font-size:9px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C2 .c2-mix-passo__evidencias{display:grid;gap:2px;margin:5px 0 0;padding:5px 6px;border:1px solid #e5e9ef;border-radius:4px;background:#f7f9fb;font-size:8px;line-height:1.3;color:var(--muted,#5a6473)}
.bloco-C2 .c2-mix-passo__evidencias>div{display:flex;gap:5px;align-items:baseline;min-width:0}
.bloco-C2 .c2-mix-passo__evidencias b{flex:0 0 auto;color:var(--ink,#1f2733);font-size:7px;text-transform:uppercase;letter-spacing:.15px}
.bloco-C2 .c2-mix-passo__evidencias span{min-width:0}
.bloco-C2 .c2-mix-passo__condicao{padding-top:3px;margin-top:2px;border-top:1px solid #e1e6ec}
.bloco-C2 .c2-fiscal{margin:7px 0 10px;padding:8px 9px;border:1px solid #d8e0ea;border-radius:6px;background:#fff;break-inside:auto;page-break-inside:auto}
.bloco-C2 .c2-fiscal__cabecalho{margin:0 0 7px;padding:0 0 7px;border-bottom:1px solid #e1e6ec;break-after:avoid;page-break-after:avoid}
.bloco-C2 .c2-fiscal__titulo{margin:0 0 5px;font-size:8.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;color:var(--ink,#1f2733)}
.bloco-C2 .c2-fiscal__motivo,.bloco-C2 .c2-fiscal__condicao{display:flex;align-items:flex-start;gap:5px;font-size:7px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C2 .c2-fiscal__motivo b,.bloco-C2 .c2-fiscal__condicao b{flex:0 0 auto;color:var(--ink,#1f2733);font-size:6.8px;text-transform:uppercase;letter-spacing:.15px}
.bloco-C2 .c2-fiscal__condicao{margin-top:3px;padding-top:3px;border-top:1px solid #eef1f4}
.bloco-C2 .c2-fiscal__tabela-wrap{margin-top:0;overflow:visible}
.bloco-C2 .c2-fiscal__tabela{width:100%;border-collapse:collapse;table-layout:fixed;border:1px solid #cfd8e4}
.bloco-C2 .c2-fiscal__tabela th{padding:4px 5px;border-right:1px solid rgba(255,255,255,.28);background:var(--brand,#2f7db7);color:#fff;font-size:6.8px;line-height:1.2;text-align:left}
.bloco-C2 .c2-fiscal__tabela th:nth-child(1){width:12%}.bloco-C2 .c2-fiscal__tabela th:nth-child(2){width:25%}.bloco-C2 .c2-fiscal__tabela th:nth-child(3){width:12%}.bloco-C2 .c2-fiscal__tabela th:nth-child(4){width:10%}.bloco-C2 .c2-fiscal__tabela th:nth-child(5){width:41%}
.bloco-C2 .c2-fiscal__tabela--sem-descricao th:nth-child(1){width:18%}.bloco-C2 .c2-fiscal__tabela--sem-descricao th:nth-child(2){width:15%}.bloco-C2 .c2-fiscal__tabela--sem-descricao th:nth-child(3){width:12%}.bloco-C2 .c2-fiscal__tabela--sem-descricao th:nth-child(4){width:55%}
.bloco-C2 .c2-fiscal__tabela td{padding:4px 5px;border-right:1px solid #d8e0ea;border-bottom:1px solid #d8e0ea;font-size:7px;line-height:1.25;vertical-align:top;color:var(--ink,#1f2733);overflow-wrap:anywhere}
.bloco-C2 .c2-fiscal__tabela tr:last-child td{border-bottom:0}.bloco-C2 .c2-fiscal__tabela th:last-child,.bloco-C2 .c2-fiscal__tabela td:last-child{border-right:0}
.bloco-C2 .c2-fiscal__codigo{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:800;white-space:nowrap}
.bloco-C2 .c2-fiscal__codigo-link{display:inline-flex;align-items:center;padding:1px 4px;border:1px solid currentColor;border-radius:3px;color:var(--brand,#2f7db7);font:inherit;line-height:1.25;text-decoration:none}
.bloco-C2 .c2-fiscal__codigo-link:hover{text-decoration:underline}
.bloco-C2 .c2-fiscal__valor,.bloco-C2 .c2-fiscal__pct{text-align:right;font-weight:750;white-space:nowrap;font-variant-numeric:tabular-nums}
.bloco-C2 .c2-fiscal__oficial{font-weight:700}.bloco-C2 .c2-fiscal__notas{color:var(--muted,#5a6473)}.bloco-C2 .c2-fiscal__sem-nome{font-weight:500;color:var(--muted,#5a6473)}
.bloco-C2 .c2-fiscal__restantes{margin:5px 0 0;font-size:7px;line-height:1.3;color:var(--muted,#5a6473)}
.bloco-C2 .c2-pack__titulo-principal{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 6px;font-size:11px;font-weight:800;line-height:1.25}
.bloco-C2 .c2-pack__redutor-badge{display:inline-flex;align-items:center;padding:2px 7px;border:1px solid #8fcdb0;border-radius:4px;background:#d8f0e2;color:#1b6b3a;font-size:8px;font-weight:850;line-height:1.2;white-space:nowrap}
.bloco-C2 .c2-pack__titulo-texto{min-width:0}
.bloco-C2 .c2-pack__meta{display:block;margin-top:3px;font-size:8.5px;font-weight:650;line-height:1.3;color:var(--muted,#5a6473);text-transform:none;letter-spacing:0}
.bloco-C2 .c2-observacao{display:flex;align-items:flex-start;gap:6px;margin:8px 0 0;padding:6px 8px;border:1px solid #dde3ea;border-radius:5px;background:#f8fafc;color:var(--muted,#5a6473);font-size:8px;line-height:1.35;text-align:left}
.bloco-C2 .c2-observacao__badge{flex:0 0 auto;display:inline-block;padding:1px 5px;border:1px solid var(--brand,var(--surface,var(--navy,#15223f)));border-radius:3px;color:var(--brand,var(--surface,var(--navy,#15223f)));font-size:6.8px;font-weight:800;letter-spacing:.2px;line-height:1.25;text-transform:uppercase;white-space:nowrap}
.bloco-C2 .c2-observacao__texto{min-width:0}
.bloco-C2 p.txt.muted{color:var(--muted,#5a6473)}
.satable--sim{border-collapse:collapse;width:100%;border:1.5px solid #94a3b8}
.satable--sim th,.satable--sim td{padding:7px 7px;font-size:9px;vertical-align:middle;border-right:1.5px solid #94a3b8;border-bottom:1.5px solid #94a3b8}
.satable--sim th:last-child,.satable--sim td:last-child{border-right:none}
.satable--sim thead th{border-bottom:1.5px solid #0f1a30;border-right:1px solid rgba(255,255,255,.28);letter-spacing:.2px}
.satable--sim thead th:last-child{border-right:none}
.satable--sim tbody tr:nth-child(even) td{background:#eef2f7}
.satable--sim tbody tr.cur td{background:#fff6df}
.satable--sim .col-ano{width:72px;max-width:78px;padding-left:7px;padding-right:5px;white-space:nowrap;background:#e2e8f0;border-right:1.5px solid #64748b}
.satable--sim .col-ano .fase{display:block;color:#64748b;font-size:7px;font-weight:600;line-height:1.2;margin-top:1px}
.satable--sim .cell-aliq-val{text-align:left;white-space:nowrap;line-height:1.25}
.satable--sim .cell-aliq-val .aliq{color:#64748b;font-size:7.2px;font-weight:600;margin-right:5px;letter-spacing:-0.01em}
.satable--sim .cell-aliq-val .aliq .aliq-tot{color:#475569}
.satable--sim .cell-aliq-val .aliq .aliq-sobra{color:#1e293b;font-weight:700}
.satable--sim .cell-aliq-val .aliq .aliq-sobra-det{color:#475569;font-weight:600}
.satable--sim .cell-aliq-val .val{color:var(--title-safe,var(--ink));font-weight:800;font-size:9.4px;white-space:nowrap}
.satable--sim .cell-aliq-val .val:has(.sim-sep){display:inline;white-space:nowrap}
.satable--sim .cell-aliq-val .sim-sep{margin:0 4px;opacity:.55;font-weight:700;color:var(--ink,#1f2733)}
.satable--sim .cell-aliq-val .sim-com-cred,.satable--sim .cell-aliq-val .sim-sem-cred{display:inline-flex;align-items:baseline;gap:3px;white-space:nowrap;font-weight:800;font-size:9.4px;opacity:1}
.satable--sim .cell-aliq-val .sim-cred-rotulo{font-size:7px;font-weight:800;text-transform:uppercase;letter-spacing:.18px}
.satable--sim .cell-aliq-val .sim-cred--menor,.leg .sim-cred--menor{color:#15803d!important}
.satable--sim .cell-aliq-val .sim-cred--maior,.leg .sim-cred--maior{color:#b42318!important}
.satable--sim .cell-aliq-val .sim-cred--igual{color:var(--title-safe,var(--ink,#1f2733))}
.satable--sim-cond th,.satable--sim-cond td{padding:6px 5px;font-size:8px}
.satable--sim-cond .col-ano{width:52px;max-width:56px}
.satable--sim-cond .cell-aliq-val{white-space:normal;line-height:1.28}
.satable--sim-cond .cell-aliq-val .aliq{display:block;margin:0 0 2px;font-size:6.7px;white-space:normal}
.satable--sim-cond .cell-aliq-val .val{display:block;font-size:8.7px}
.satable--sim tr.cur .cell-aliq-val .val{color:var(--title-safe,var(--ink))}`;
}

module.exports = {
  css,
  META,
  render,
  renderCascaHtml,
  fBRL,
  fPct,
  dinheiroMes,
  aliqHibrido,
};
