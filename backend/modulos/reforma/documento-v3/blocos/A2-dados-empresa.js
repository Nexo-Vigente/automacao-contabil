// ─────────────────────────────────────────────────────────────────────────────
// LEGADO V2 — CÓPIA INTEGRAL IMUTÁVEL
// Origem: documento-v2/blocos/A2-dados-empresa.js
// Para recuperar a fonte, remova somente o prefixo `// ` de cada linha abaixo.
// Este trecho é referência de auditoria; não é executado nem atualizado.
// ─────────────────────────────────────────────────────────────────────────────
// /**
//  * Bloco A2 — Dados da empresa (cadastro)
//  * Card "Sua empresa": razão, CNPJ, regime humano, todas as atividades, município.
//  */
// 'use strict';
//
// const { esc } = require('../tema');
// const { rotuloRegimeHumano } = require('../empresa-leve-v2');
//
// const META = {
//   id: 'A2',
//   titulo: 'Dados da empresa',
//   descricao: 'Card SUA EMPRESA — razão, CNPJ, regime, atividades (todas), município',
// };
//
// function fmtCnpj(v) {
//   const d = String(v || '').replace(/\D/g, '').slice(0, 14);
//   if (d.length !== 14) return esc(v || '—');
//   return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
// }
//
// function fmtCnae(cod) {
//   const d = String(cod || '').replace(/\D/g, '');
//   if (d.length === 7) return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}`;
//   return d || '';
// }
//
// /** Texto plano (logs / fallback). */
// function rotuloRegime(emp) {
//   const base = emp.regimeLabel || rotuloRegimeHumano(emp.regime || emp.raw?.regime_tributario);
//   const anexos = emp.anexos || [];
//   if (!base && !anexos.length) return '—';
//   if (base === 'Simples Nacional' && anexos.length === 1) {
//     return `Simples Nacional · Anexo ${anexos[0]}`;
//   }
//   if (base === 'Simples Nacional' && anexos.length > 1) {
//     const ult = anexos[anexos.length - 1];
//     const resto = anexos.slice(0, -1).join(', ');
//     return `Simples Nacional · Anexos ${resto} e ${ult}`;
//   }
//   if (base) return base;
//   return '—';
// }
//
// /** Regime em badge (+ anexos). */
// function regimeHtml(emp) {
//   const base = emp.regimeLabel || rotuloRegimeHumano(emp.regime || emp.raw?.regime_tributario);
//   const anexos = Array.isArray(emp.anexos) ? emp.anexos : [];
//   const badgeRegime = base
//     ? `<span class="a2-badge a2-badge--regime">${esc(base)}</span>`
//     : '';
//   const badgesAnexo = anexos
//     .map((a) => `<span class="a2-badge a2-badge--anexo">Anexo ${esc(String(a))}</span>`)
//     .join('');
//
//   if (!badgeRegime && !badgesAnexo) return '—';
//   return `${badgeRegime}${badgesAnexo}`;
// }
//
// function municipioTxt(emp) {
//   const m = String(emp.municipio || '').trim();
//   const uf = String(emp.uf || '').trim();
//   if (m && uf) return `${m}/${uf}`;
//   return m || uf || '—';
// }
//
// function atividadesHtml(emp) {
//   const lista = Array.isArray(emp.atividades) && emp.atividades.length
//     ? emp.atividades
//     : [{
//       codigo: emp.cnae_principal,
//       descricao: emp.cnae_descricao,
//       principal: true,
//     }].filter((a) => a.codigo || a.descricao);
//
//   if (!lista.length) return '';
//
//   const itens = lista.map((a) => {
//     const cod = fmtCnae(a.codigo);
//     const desc = String(a.descricao || '').trim();
//     const anexosAtiv = Array.isArray(a.anexos) ? a.anexos : [];
//     const anexoEnd = anexosAtiv
//       .map((x) => `<span class="a2-badge a2-badge--anexo">Anexo ${esc(String(x))}</span>`)
//       .join('');
//     const badgeFr = a.fator_r
//       ? ' <span class="a2-badge a2-badge--fator-r">Fator R</span>'
//       : '';
//     const badgePri = a.principal
//       ? ' <span class="a2-badge a2-badge--pri">Principal</span>'
//       : '';
//     // Ordem numa linha: CNAE — nome + anexo + Fator R (se houver)
//     const partes = [];
//     if (cod) partes.push(`<b class="a2-cod">${esc(cod)}</b>`);
//     if (desc) partes.push(`<b class="a2-nome">${esc(desc)}</b>`);
//     const meio = partes.length ? partes.join(' — ') : '—';
//     return `<li>${meio}${anexoEnd ? ` ${anexoEnd}` : ''}${badgeFr}${badgePri}</li>`;
//   }).join('');
//
//   return `<div class="wide a2-ativs"><span class="a2-lbl">Atividades</span><ul class="a2-ativ-list">${itens}</ul></div>`;
// }
//
// /**
//  * @param {{ empresa?: object }} ctx
//  */
// function render(ctx = {}) {
//   const emp = ctx.empresa;
//   if (!emp) {
//     return `<div class="bloco bloco-A2" data-bloco="A2">
//   <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
//     <p class="txt">Empresa não carregada.</p>
//   </div></div>`;
//   }
//
//   const pasta = emp.pasta || emp.raw?.numero_pasta || emp.raw?.pasta || null;
//
//   return `<div class="bloco bloco-A2" data-bloco="A2">
//   <div class="sec">
//     <div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
//     <div class="apres">
//       <div><span class="a2-lbl">Razão social</span><b>${esc(emp.razao || emp.nome || '—')}</b></div>
//       <div><span class="a2-lbl">CNPJ</span><b>${fmtCnpj(emp.cnpj)}</b></div>
//       <div><span class="a2-lbl">Regime</span><b class="a2-regime">${regimeHtml(emp)}</b></div>
//       <div><span class="a2-lbl">Município</span><b>${esc(municipioTxt(emp))}</b></div>
//       ${pasta ? `<div><span class="a2-lbl">Pasta</span><b>${esc(String(pasta))}</b></div>` : ''}
//       ${atividadesHtml(emp)}
//     </div>
//   </div>
// </div>`;
// }
//
// module.exports = { META, render, fmtCnpj, rotuloRegime, regimeHtml };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — implementação executada pelo documento 3.001
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'A2',
  titulo: 'Dados da empresa',
  descricao: 'Card SUA EMPRESA — razão, CNPJ, regime, atividades cadastrais e município',
};

function fmtCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return esc(v || '—');
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function fmtCnae(v) {
  const d = String(v || '').replace(/\D/g, '');
  return d.length === 7 ? `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}` : d;
}

function rotuloRegime(raw) {
  const s = String(raw || '').trim().toLowerCase().normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[_-]+/g, ' ');
  if (!s) return '';
  if (s.includes('mei')) return 'MEI';
  if (s.includes('simples')) return 'Simples Nacional';
  if (s.includes('presumido')) return 'Lucro Presumido';
  if (s.includes('real')) return 'Lucro Real';
  if (s.includes('imune') || s.includes('isento')) return 'Imune/Isento';
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function regimeHtml(emp) {
  const regime = rotuloRegime(emp.regime);
  const anexos = Array.isArray(emp.anexos) ? emp.anexos : [];
  const badgeRegime = regime
    ? `<span class="a2-badge a2-badge--regime">${esc(regime)}</span>` : '';
  const badgesAnexo = anexos.map((a) =>
    `<span class="a2-badge a2-badge--anexo">Anexo ${esc(a)}</span>`).join('');
  return badgeRegime || badgesAnexo ? `${badgeRegime}${badgesAnexo}` : '—';
}

function municipioTxt(emp) {
  const municipio = String(emp.municipio || '').trim();
  const uf = String(emp.uf || '').trim();
  return municipio && uf ? `${municipio}/${uf}` : municipio || uf || '—';
}

function atividadesHtml(emp) {
  const atividades = Array.isArray(emp.atividades) ? emp.atividades : [];
  if (!atividades.length) return '';
  const itens = atividades.map((atividade) => {
    const partes = [];
    const codigo = fmtCnae(atividade.codigo);
    const descricao = String(atividade.descricao || '').trim();
    if (codigo) partes.push(`<b class="a2-cod">${esc(codigo)}</b>`);
    if (descricao) partes.push(`<b class="a2-nome">${esc(descricao)}</b>`);
    const anexos = atividade.fichaRevisada && Array.isArray(atividade.anexos)
      ? atividade.anexos : [];
    const badgesAnexo = anexos.map((a) =>
      ` <span class="a2-badge a2-badge--anexo">Anexo ${esc(a)}</span>`).join('');
    const badgeFatorR = atividade.fichaRevisada && atividade.fator_r
      ? ' <span class="a2-badge a2-badge--fator-r">Fator R</span>' : '';
    const badge = atividade.principal
      ? ' <span class="a2-badge a2-badge--pri">Principal</span>' : '';
    return `<li>${partes.join(' — ') || '—'}${badgesAnexo}${badgeFatorR}${badge}</li>`;
  }).join('');
  return `<div class="wide a2-ativs"><span class="a2-lbl">Atividades cadastrais</span><ul class="a2-ativ-list">${itens}</ul></div>`;
}

function css() {
  return `
.bloco-A2 .sec-h{display:flex;align-items:center;gap:6px;margin:6px 0 4px;break-after:avoid}
.bloco-A2 .sec-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}
.bloco-A2 .sec-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}
.bloco-A2 .apres{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 10px;border:1px solid #e6e8ec;border-radius:7px;padding:10px 12px;background:#f6f7f9}
.bloco-A2 .apres .wide{grid-column:1/-1}
.bloco-A2 .a2-lbl{display:block;font-size:7px;letter-spacing:.4px;text-transform:uppercase;font-weight:800;color:#9aa4b2;margin-bottom:2px}
.bloco-A2 .apres b{font-size:9.5px;color:#1f2733!important;font-weight:700}
.bloco-A2 .a2-ativ-list{margin:0;padding:0 0 0 14px;list-style:disc}
.bloco-A2 .a2-ativ-list li{font-size:10.5px;font-weight:700;color:#1f2733;margin:0 0 2px;line-height:1.35}
.bloco-A2 .a2-cod,.bloco-A2 .a2-nome{font-size:10.5px!important;font-weight:700;color:#1f2733!important}
.bloco-A2 .a2-cod{font-variant-numeric:tabular-nums;white-space:nowrap}
.bloco-A2 .a2-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:3px;padding:1px 5px;vertical-align:middle;margin:0 0 0 4px;line-height:1.2;white-space:nowrap}
.bloco-A2 .a2-badge--pri{color:#fff;background:var(--gold);border:1px solid var(--gold)}
.bloco-A2 .a2-badge--anexo{color:var(--gold);background:#fff;border:1px solid var(--gold)}
.bloco-A2 .a2-badge--fator-r{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-A2 .a2-badge--regime{color:#fff;background:var(--brand,var(--navy,#15223f));border:1px solid var(--brand,var(--navy,#15223f));margin:0 4px 2px 0}
.bloco-A2 .sec > .apres + .sec-h{margin-top:12px}
`.trim();
}

function card(emp, titulo) {
  const pasta = emp.pasta || null;
  return `<div class="sec-h"><div class="bar"></div><h2>${esc(titulo)}</h2></div>
    <div class="apres">
      <div><span class="a2-lbl">Razão social</span><b>${esc(emp.razao || '—')}</b></div>
      <div><span class="a2-lbl">CNPJ</span><b>${fmtCnpj(emp.cnpj)}</b></div>
      <div><span class="a2-lbl">Regime</span><b class="a2-regime">${regimeHtml(emp)}</b></div>
      <div><span class="a2-lbl">Município</span><b>${esc(municipioTxt(emp))}</b></div>
      ${pasta ? `<div><span class="a2-lbl">Pasta</span><b>${esc(pasta)}</b></div>` : ''}
      ${atividadesHtml(emp)}
    </div>`;
}

function render(ctx = {}) {
  const emp = ctx.empresa;
  if (!emp) throw new Error('DOCUMENTO_V3_A2_EMPRESA_AUSENTE');
  const filial = ctx.filial || null;
  return `<div class="rt3-bloco bloco-A2" data-bloco="A2">
  <div class="sec">
    ${card(emp, 'Sua empresa')}
    ${filial ? card(filial, 'Filial') : ''}
  </div>
</div>`;
}

module.exports = { META, render, css, fmtCnpj, fmtCnae, rotuloRegime, regimeHtml, card };
