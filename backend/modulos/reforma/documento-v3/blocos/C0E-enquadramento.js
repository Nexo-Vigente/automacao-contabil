// /**
//  * Bloco C0E — Base legal / enquadramento (fator · redutor)
//  * Cards por ramo com emissão; badge Dúvida / Classificado.
//  */
// 'use strict';
// 
// const { esc } = require('../tema');
// 
// const META = {
//   id: 'C0E',
//   titulo: 'Base legal / enquadramento',
//   descricao: 'Fator/redutor LC 214 — por atividade com emissão',
// };
// 
// function fPct(n) {
//   const v = Number(n);
//   if (!Number.isFinite(v)) return '—';
//   return `${String(v).replace('.', ',')}%`;
// }
// 
// function textoEnquadramento(e) {
//   if (!e) return '—';
//   if (e.fatorAliquota === 0) {
//     return e.efeitoCredito === 'isencao'
//       ? 'Isenção nesta operação (a lei anula créditos anteriores do vendedor)'
//       : 'Alíquota zero nesta operação (o vendedor mantém créditos anteriores)';
//   }
//   if (e.reducaoPct > 0) {
//     return `Atividade com redução de <b>${esc(String(e.reducaoPct))}%</b> sobre a alíquota de referência (redutor setorial da LC 214)`;
//   }
//   return 'Sem redutor setorial nesta atividade — alíquota de referência cheia.';
// }
// 
// function badgeHtml(badge) {
//   if (!badge?.label) return '';
//   let cls = 'enq-badge enq-badge--classificado';
//   if (badge.tipo === 'duvida') cls = 'enq-badge enq-badge--duvida';
//   else if (badge.tipo === 'classificado_sem_redutor') cls = 'enq-badge enq-badge--sem-redutor';
//   else if (badge.tipo === 'classificado_redutor') cls = 'enq-badge enq-badge--com-redutor';
//   return `<span class="${cls}">${esc(badge.label)}</span>`;
// }
// 
// function textoBaseLegal(e) {
//   // “Docinho”: artigo + breve do que fala (texto completo no final do PDF depois)
//   if (e?.baseLegal) return esc(e.baseLegal);
//   if (e?.artigosLabel && e?.resumoTecnico) {
//     const breve = String(e.resumoTecnico).replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0];
//     const curto = breve.length > 110 ? `${breve.slice(0, 107)}…` : breve;
//     return `${esc(e.artigosLabel)} — ${esc(curto)}`;
//   }
//   return esc(e?.artigosLabel || '—');
// }
// 
// function textoCodigosServico(e) {
//   const det = Array.isArray(e.codigosDetalhe) ? e.codigosDetalhe : [];
//   if (det.length) {
//     const partes = det.slice(0, 4).map((d) => {
//       const cod = esc(String(d.codigo || ''));
//       const nome = d.nome ? ` — ${esc(d.nome)}` : '';
//       return `<b>${cod}</b>${nome}`;
//     });
//     return partes.join('<br>') + (det.length > 4 ? '<br>…' : '');
//   }
//   if ((e.codigos || []).length) {
//     return esc(e.codigos.slice(0, 6).join(', ')) + (e.codigos.length > 6 ? '…' : '');
//   }
//   return null;
// }
// 
// function ramoCardHtml(e, ctx) {
//   if (!e) return '';
//   const ref = e.aliquotaReferencia || { total: 26.5 };
//   const aliq = e.aliquotaEfetiva || {};
//   const aliqEfetivaTxt = aliq.total != null ? fPct(aliq.total) : '—';
//   const cnae = e.cnae || '—';
//   const cnaeNome = e.cnaeNome ? ` — ${esc(e.cnaeNome)}` : '';
//   const regime = ctx.enquadramentoLeve?.regimeLabel || ctx.empresa?.regimeLabel || '';
//   const isSimples = /simples/i.test(String(regime || ctx.empresa?.regime || ''));
// 
//   const itens = [
//     ['Atividade', esc(e.perfilNome || '—')],
//     ['CNAE', `<b>${esc(String(cnae))}</b>${cnaeNome}`],
//   ];
//   const codSrv = textoCodigosServico(e);
//   if (codSrv) {
//     itens.push(['Cód. serviço', codSrv]);
//   } else if ((e.ncms || []).length) {
//     itens.push(['NCM', esc(e.ncms.slice(0, 6).join(', ')) + (e.ncms.length > 6 ? '…' : '')]);
//   }
//   itens.push(
//     ['Base legal', textoBaseLegal(e)],
//     ['Enquadramento', textoEnquadramento(e)],
//   );
//   if (isSimples) {
//     itens.push(['Simples Nacional', 'LC 123 arts. 13 e 18 (redação LC 214/2025 e LC 227/2026)']);
//   }
//   if (aliq.total != null) {
//     itens.push(['Alíquota estimada', `${fPct(ref.total)} → <b>${aliqEfetivaTxt}</b> após o ajuste setorial`]);
//   }
// 
//   const flag = e.badge?.tipo === 'duvida' && e.flagTexto
//     ? `<div class="leg enq-flag">${esc(e.flagTexto)}</div>`
//     : '';
// 
//   return `<div class="enq-card${e.badge?.tipo === 'duvida' ? ' enq-card--duvida' : ''}">
//     <div class="enq-card__top">${badgeHtml(e.badge)}</div>
//     <div class="enq-list">
//       ${itens.map(([k, v]) => `<div class="enq-item"><span>${esc(k)}</span><div>${v}</div></div>`).join('')}
//     </div>
//     ${flag}
//   </div>`;
// }
// 
// function naoMapeadoHtml(e) {
//   const nm = e?.naoMapeado || {};
//   return `<div class="enq-card">
//     <div class="enq-list">
//       <div class="enq-item"><span>Atividade</span><div>${esc(e?.perfilNome || 'Não mapeado')}</div></div>
//       <div class="enq-item"><span>CNAE</span><div>${esc(nm.cnae || e?.cnaeUsado || '—')}</div></div>
//       <div class="enq-item"><span>Enquadramento</span><div>Atividade ainda não mapeada no catálogo LC 214 — simulação ilustra alíquota cheia.</div></div>
//     </div>
//   </div>`;
// }
// 
// /**
//  * @param {{ enquadramentoLeve?: object, empresa?: object }} ctx
//  */
// function render(ctx = {}) {
//   const data = ctx.enquadramentoLeve;
//   const e = data?.enquadramento;
//   const ramos = data?.ramos || [];
// 
//   if (!e && !ramos.length) {
//     return `<div class="bloco bloco-C0E" data-bloco="C0E">
//   <div class="sec">
//     <div class="c0e-cap">Base legal / enquadramento</div>
//     <hr class="c0e-cap-rule">
//     <p class="txt muted">Sem dados de CNAE para classificar o redutor.</p>
//   </div>
// </div>`;
//   }
// 
//   let corpo = '';
//   if (e?.desfecho === 'nao_mapeado' && !ramos.length) {
//     corpo = naoMapeadoHtml(e);
//   } else if (ramos.length) {
//     corpo = ramos.map((r) => ramoCardHtml(r, ctx)).join('\n');
//   } else if (e?.desfecho === 'regime_especifico_nao_simulavel') {
//     corpo = ramoCardHtml({
//       ...e,
//       cnae: e.cnaeUsado,
//       cnaeNome: null,
//       badge: null,
//     }, ctx);
//   } else {
//     corpo = ramoCardHtml({
//       ...e,
//       cnae: e.cnaeUsado,
//       cnaeNome: null,
//       badge: null,
//     }, ctx);
//   }
// 
//   const fatorLeg = data?.fatorAliquota != null && data.fatorAliquota < 1
//     ? `<div class="leg">Fator âncora: <b>${esc(String(data.fatorAliquota).replace('.', ','))}</b> (maior receita). Simulação rateia por emissão quando há mix de redutores.</div>`
//     : (data?.fatorAliquota === 1
//       ? '<div class="leg">Fator âncora: <b>1</b> (maior receita sem redutor). Se a emissão misturar redutores, a simulação rateia — ver bloco Simulação.</div>'
//       : '');
// 
//   const origemLeg = data?.origem === 'emissao'
//     ? '<div class="leg">Âncora pela emissão (CNAEs com nota). Badge = posição do mapa de estudo — contador confirma.</div>'
//     : '';
// 
//   return `<div class="bloco bloco-C0E" data-bloco="C0E">
//   <div class="sec">
//     <div class="c0e-cap">Base legal / enquadramento</div>
//     <hr class="c0e-cap-rule">
//     ${corpo}
//     ${fatorLeg}
//     ${origemLeg}
//   </div>
// </div>`;
// }
// 
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — tradução do veredito documental do Motor V3
// ─────────────────────────────────────────────────────────────────────────────
'use strict';
const { esc } = require('../tema-v3');

const META = {
  id: 'C0E',
  titulo: 'Base legal / enquadramento',
  descricao: 'Estado, fundamento, fator e provas por resultado documental do Motor V3',
};

function fatorTexto(card) {
  if (card.status === 'sem_redutor') {
    return 'Sem redutor setorial nesta atividade — alíquota de referência cheia.';
  }
  if (card.fator == null) {
    return card.efeito?.tipo === 'regime_proprio'
      ? 'Regime específico com forma de apuração própria; não representado por redutor único.'
      : 'Enquadramento em dúvida na base auditada.';
  }
  const reducao = card.fator < 1 ? Math.round((1 - card.fator) * 10000) / 100 : 0;
  const efeito = card.efeito?.tipo === 'isencao' ? 'isenção'
    : card.efeito?.tipo === 'aliquota_zero' ? 'alíquota zero'
      : `redução de <b>${String(reducao).replace('.', ',')}%</b> sobre a alíquota de referência`;
  return card.status === 'entra'
    ? `Atividade com ${efeito} (redutor setorial da LC 214).`
    : `Possível ${efeito}; classificação em dúvida.`;
}

function baseLegal(card) {
  if (card.artigos?.length) {
    const prefixo = card.artigos.length === 1 ? 'art.' : 'arts.';
    return `LC 214/2025, ${prefixo} ${esc(card.artigos.join(', '))}${card.inciso ? `, inciso ${esc(card.inciso)}` : ''}`;
  }
  throw new Error(`DOCUMENTO_V3_C0E_ARTIGO_AUSENTE: ${card.atividade?.codigo || 'sem_cnae'}`);
}

function badge(card) {
  let classe = 'enq-badge--duvida';
  if (card.badge.tipo === 'classificado_redutor') classe = 'enq-badge--com-redutor';
  if (card.badge.tipo === 'classificado_sem_redutor') classe = 'enq-badge--sem-redutor';
  return `<span class="enq-badge ${classe}">${esc(card.badge.label || 'Dúvida')}</span>`;
}

function atividadeTexto(card) {
  return esc(card.perfilNome || 'Sem redutor setorial');
}

function cnaeTexto(card) {
  if (!card.atividade?.codigo) return 'Sem CNAE';
  return `<b>${esc(card.atividade.codigo)}</b>${card.atividade.descricao ? ` — ${esc(card.atividade.descricao)}` : ''}`;
}

function linhasCodigos(card) {
  const servicos = card.codigosServico || [];
  if (servicos.length) {
    return [['Cód. serviço', servicos.slice(0, 4).map((item) =>
      `<b>${esc(item.codigo)}</b>${item.nome ? ` — ${esc(item.nome)}` : ''}`).join('<br>')]];
  }
  return [];
}

function cardHtml(card, ctx) {
  const regime = String(ctx.empresa?.regime || ctx.empresa?.raw?.regime_tributario || '');
  const ref = card.aliquotaReferencia;
  const estimada = card.aliquotaEstimada;
  const itens = [
    ['Atividade', atividadeTexto(card)],
    ['CNAE', cnaeTexto(card)],
    ...linhasCodigos(card),
    ['Base legal', baseLegal(card)],
    ['Enquadramento', fatorTexto(card)],
  ];
  if (/simples/i.test(regime)) itens.push(['Simples Nacional', 'LC 123, arts. 13 e 18 (redação LC 214/2025 e LC 227/2026)']);
  if (ref != null && estimada != null) {
    const complemento = card.status === 'sem_redutor'
      ? 'sem ajuste setorial'
      : 'após o ajuste setorial';
    itens.push(['Alíquota estimada', `${String(ref).replace('.', ',')}% → <b>${String(estimada).replace('.', ',')}%</b> ${complemento}`]);
  }
  return `<div class="enq-card${card.badge.tipo === 'duvida' ? ' enq-card--duvida' : ''}">
    <div class="enq-card__top">${badge(card)}</div>
    <div class="enq-list">${itens.map(([k, v]) => `<div class="enq-item"><span>${esc(k)}</span><div>${v}</div></div>`).join('')}</div>
  </div>`;
}

function tituloFaixa(texto) {
  return `<div class="sec-h c0e-faixa-h"><div class="bar"></div><h2>${esc(texto)}</h2></div>`;
}

function corpoCards(data, ctx) {
  if (!data) throw new Error('DOCUMENTO_V3_C0E_BASE_AUSENTE');
  return data.cards.length
    ? data.cards.map((card) => cardHtml(card, ctx)).join('\n')
    : '<p class="txt muted">Sem parcelas documentais para classificar.</p>';
}

function render(ctx = {}) {
  const data = ctx.enquadramentoLegal;
  if (!data) throw new Error('DOCUMENTO_V3_C0E_BASE_AUSENTE');
  const cabeca = `<div class="rt3-bloco bloco-C0E" data-bloco="C0E"><div class="sec">
    <div class="rt3-cap c0e-cap">Base legal / enquadramento</div><hr class="rt3-cap-rule c0e-cap-rule">`;
  if (ctx.enquadramentoLegalFilial && ctx.enquadramentoLegalPessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpoCards(data, ctx)
      + tituloFaixa('Filial') + corpoCards(ctx.enquadramentoLegalFilial, ctx)
      + tituloFaixa('Pessoa jurídica') + corpoCards(ctx.enquadramentoLegalPessoaJuridica, ctx)
      + '</div></div>';
  }
  return cabeca + corpoCards(data, ctx) + '</div></div>';
}

function css() {
  return [
    '.bloco-C0E .enq-card{margin:10px 0 0;padding:10px 12px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd;break-inside:avoid}',
    '.bloco-C0E .enq-card--duvida{border-color:#e6c84a;background:#fffceb}',
    '.bloco-C0E .enq-card__top{display:flex;justify-content:flex-end;margin:0 0 4px}',
    '.bloco-C0E .enq-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px;line-height:1.25}',
    '.bloco-C0E .enq-badge--duvida{color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a}',
    '.bloco-C0E .enq-badge--com-redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}',
    '.bloco-C0E .enq-badge--sem-redutor{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}',
    '.bloco-C0E .enq-list{display:block;margin:0 0 8px;border-top:1px solid #e7eaf0}',
    '.bloco-C0E .enq-item{display:grid;grid-template-columns:92px 1fr;gap:8px;padding:4px 0;border-bottom:1px solid #e7eaf0}',
    '.bloco-C0E .enq-item>span{font-size:7.5px;font-weight:800;text-transform:uppercase;color:var(--muted,#5a6473)}',
    '.bloco-C0E .enq-item>div{font-size:9px;line-height:1.35;color:var(--ink,#1f2733)}',
    '.bloco-C0E .c0e-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-C0E .c0e-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-C0E .c0e-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
  ].join('\n');
}

module.exports = { META, render, css, fatorTexto, baseLegal, atividadeTexto };
