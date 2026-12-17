// /**
//  * Bloco C0 — Base da simulação (abre capítulo Reforma)
//  * Título + partilha enxuta + progressão CBS/IBS.
//  */
// 'use strict';
// 
// const reformaSim = require('../../reforma-simulacao.service');
// const { esc } = require('../tema');
// 
// const META = {
//   id: 'C0',
//   titulo: 'Base da simulação',
//   descricao: 'Partilha DAS (anexos da empresa) + progressão CBS/IBS',
// };
// 
// function cellPct(n) {
//   const v = Number(n);
//   if (!Number.isFinite(v) || v === 0) return '<td class="r">—</td>';
//   const txt = v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
//   return `<td class="r">${txt}</td>`;
// }
// 
// function anexosDaEmpresa(ctx) {
//   const set = new Set();
//   const push = (a) => {
//     const n = reformaSim.normalizarAnexo(a);
//     if (n) set.add(n);
//   };
//   const r = ctx.resumoHoje || {};
//   for (const a of r.anexos || []) push(a);
//   if (r.anexo) push(r.anexo);
//   for (const d of r.detalheAnexos || []) push(d.anexo);
//   for (const t of ctx.tabelasSimples?.tabelas || []) push(t.anexo);
//   for (const it of ctx.composicaoDas?.items || []) push(it.anexo);
//   return [...set].sort((a, b) => String(a).localeCompare(String(b)));
// }
// 
// /**
//  * @param {{ resumoHoje?: object, tabelasSimples?: object, composicaoDas?: object }} ctx
//  */
// function render(ctx = {}) {
//   const params = reformaSim.getParams();
//   const rtAll = params.reparticao_tributos || {};
//   const daEmpresa = anexosDaEmpresa(ctx);
//   const anexosPartilha = daEmpresa.length
//     ? daEmpresa.filter((a) => rtAll[a])
//     : ['I', 'II', 'III', 'IV', 'V'].filter((a) => rtAll[a]);
// 
//   const rowsDas = anexosPartilha.map((an, i) => {
//     const rt = rtAll[an] || {};
//     const zebra = i % 2 ? ' zebra' : '';
//     const cur = daEmpresa.includes(an) ? ' cur' : '';
//     return `<tr class="${(zebra + cur).trim()}">
//       <td><b>${esc(an)}</b></td>
//       ${cellPct(rt.irpj)}
//       ${cellPct(rt.csll)}
//       ${cellPct(rt.cofins)}
//       ${cellPct(rt.pis)}
//       ${cellPct(rt.cpp)}
//       ${cellPct(rt.icms)}
//       ${cellPct(rt.iss)}
//       ${cellPct(rt.ipi)}
//     </tr>`;
//   }).join('');
// 
//   const ref = params.aliquota_referencia || {};
//   const refCbs = Number(ref.cbs) || 0;
//   const refIbs = Number(ref.ibs) || 0;
//   const crono = params.cronograma || {};
//   const anos = Object.keys(crono).sort();
//   const round2 = (n) => Math.round(Number(n) * 100) / 100;
// 
//   const rowsIva = anos.map((ano, i) => {
//     const c = crono[ano] || {};
//     const zebra = i % 2 ? ' zebra' : '';
//     const cur = Number(ano) === 2033 ? ' cur' : '';
//     let cbs = 0;
//     let ibs = 0;
//     if (c.simples_pode_optar_efeito) {
//       const cbsPp = Number(c.cbs_pp_ajuste) || 0;
//       cbs = Math.max(0, round2((Number(c.cbs_fator) || 0) * (refCbs + cbsPp)));
//       ibs = round2((Number(c.ibs_fator) || 0) * refIbs);
//     }
//     const tot = round2(cbs + ibs);
//     return `<tr class="${(zebra + cur).trim()}">
//       <td><b>${esc(ano)}</b></td>
//       ${cellPct(cbs)}
//       ${cellPct(ibs)}
//       ${cellPct(tot)}
//       <td>${esc(c.fase || '—')}</td>
//     </tr>`;
//   }).join('');
// 
//   const partilhaTitulo = daEmpresa.length
//     ? `Partilha do DAS — Anexo${daEmpresa.length > 1 ? 's' : ''} ${esc(daEmpresa.join(' · '))}`
//     : 'Partilha do DAS — Anexos I a V';
// 
//   return `<div class="bloco bloco-C0" data-bloco="C0">
//   <div class="sec">
//     <div class="c0-cap">Reforma tributária</div>
//     <hr class="c0-cap-rule">
// 
//     <div class="sec-h"><div class="bar"></div><h2>${partilhaTitulo}</h2></div>
//     <div class="satable-wrap bate-wrap"><table class="satable satable--bate">
//       <thead><tr>
//         <th>Anexo</th>
//         <th class="r">IRPJ</th><th class="r">CSLL</th><th class="r">COFINS</th><th class="r">PIS</th>
//         <th class="r">CPP</th><th class="r">ICMS</th><th class="r">ISS</th><th class="r">IPI</th>
//       </tr></thead>
//       <tbody>${rowsDas}</tbody>
//     </table></div>
// 
//     <div class="sec-h" style="margin-top:14px"><div class="bar"></div><h2>Progressão CBS / IBS</h2></div>
//     <div class="satable-wrap bate-wrap"><table class="satable satable--bate">
//       <thead><tr>
//         <th>Ano</th>
//         <th class="r">CBS</th><th class="r">IBS</th><th class="r">Total</th>
//         <th>Fase</th>
//       </tr></thead>
//       <tbody>${rowsIva}</tbody>
//     </table></div>
//     <div class="leg">Alíquotas CBS/IBS = estimativa · 2033 = regime pleno.</div>
//   </div>
// </div>`;
// }
// 
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — partilha referencial declarada + progressão estimada versionada
// ─────────────────────────────────────────────────────────────────────────────
'use strict';
const {esc}=require('../tema-v3');
const META={id:'C0',titulo:'Base da simulação',descricao:'Partilha do DAS e progressão estimada CBS/IBS'};
function pct(v){const n=Number(v);return !n?'—':n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});}
function render(ctx={}){
 const d=ctx.baseSimulacao;if(!d)throw new Error('DOCUMENTO_V3_C0_BASE_AUSENTE');
 const rowsIva=d.progressao.map((a,i)=>'<tr class="'+(i%2?'zebra ':'')+(a.pleno?'cur':'')+'"><td><b>'+a.ano+'</b></td><td class="r">'+pct(a.cbs)+'</td><td class="r">'+pct(a.ibs)+'</td><td class="r">'+pct(a.total)+'</td><td>'+esc(a.fase)+'</td></tr>').join('');
 return '<div class="rt3-bloco bloco-C0" data-bloco="C0"><div class="sec"><div class="rt3-cap c0-cap">Reforma tributária</div><hr class="rt3-cap-rule c0-cap-rule">'
  +'<div class="sec-h c0-progressao"><div class="bar"></div><h2>Progressão CBS / IBS</h2></div><div class="satable-wrap bate-wrap"><table class="satable satable--bate"><thead><tr><th>Ano</th><th class="r">CBS</th><th class="r">IBS</th><th class="r">Total</th><th>Fase</th></tr></thead><tbody>'+rowsIva+'</tbody></table></div><div class="leg"><b>Estimativa:</b> alíquotas de referência não definitivas · 2033 = cenário pleno.</div></div></div>';
}
function css(){return ['.bloco-C0 .c0-progressao{margin-top:14px}','.bloco-C0 .c0-partilha-leg{margin-top:5px}'].join('\n');}
module.exports={META,render,css};
