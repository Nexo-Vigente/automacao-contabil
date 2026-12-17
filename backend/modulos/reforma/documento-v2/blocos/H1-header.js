/**
 * Bloco H1 — Header do PDF Reforma v2 (autônomo).
 * Marca do escritório + tag ANÁLISE / REFORMA + filete.
 * CSS 100% neste arquivo — não usa classes nem documento.css do PDF antigo.
 */
'use strict';

const docPdf = require('../../../cps/escritorio-documento-pdf.service');
const { esc } = require('../tema');

const META = {
  id: 'H1',
  titulo: 'Header (marca do escritório)',
  descricao: 'Barra com logo/cores + tag ANÁLISE INDIVIDUAL / REFORMA TRIBUTÁRIA + filete (CSS próprio v2)',
};

/** Estilos só do H1 — injetados pelo montar.js. */
function css() {
  return `
.bloco-H1{margin:0;padding:0}
.bloco-H1 .h1-bar{
  display:flex;align-items:center;justify-content:space-between;gap:12px;
  background:var(--navy,#15223f);color:var(--head-fg,#fff);
  padding:12px 16px;border-radius:0
}
.bloco-H1 .h1-brand{display:flex;align-items:center;gap:12px;min-width:0}
.bloco-H1 .h1-brand__logo{
  height:40px;width:auto;max-width:140px;object-fit:contain;
  display:block;flex:0 0 auto;background:transparent
}
.bloco-H1 .h1-brand__text{display:flex;flex-direction:column;justify-content:center;min-width:0}
.bloco-H1 .h1-brand__nome{
  font-size:15px;font-weight:800;letter-spacing:.5px;line-height:1.15;
  margin:0;color:var(--head-fg,#fff)
}
.bloco-H1 .h1-brand__sub{
  font-size:9px;letter-spacing:2.2px;font-weight:700;line-height:1.15;
  margin:3px 0 0;color:var(--gold-text,var(--gold,#c6a23a))
}
.bloco-H1 .h1-tag{
  background:var(--tag-bg,var(--gold,#c6a23a));color:var(--tag-fg,#fff);
  padding:7px 12px;border-radius:6px;text-align:right;flex:0 0 auto
}
.bloco-H1 .h1-tag b{display:block;font-size:12px;font-weight:800}
.bloco-H1 .h1-tag small{display:block;font-size:8.5px;opacity:.92;margin-top:1px}
.bloco-H1 .h1-rule{display:block;height:4px;background:var(--gold,#c6a23a);margin:0;border:0}
`.trim();
}

/**
 * @param {{ tema: object, tagTitulo?: string, tagSub?: string }} ctx
 */
function render(ctx = {}) {
  const tema = ctx.tema;
  if (!tema) throw new Error('H1: tema obrigatório');
  const tagTitulo = ctx.tagTitulo || 'ANÁLISE INDIVIDUAL';
  const tagSub = ctx.tagSub || 'REFORMA TRIBUTÁRIA';
  const nome = esc(tema.marca || 'Escritório');
  const sub = esc(tema.subtitulo || 'CONTABILIDADE');
  const logoUri = docPdf.logoDataUriFromPath(tema.logo_path);
  const logo = logoUri
    ? `<img class="h1-brand__logo" src="${logoUri}" alt="${nome}" />`
    : '';
  return `<div class="bloco bloco-H1" data-bloco="H1">
  <div class="h1-bar">
    <div class="h1-brand">${logo}<div class="h1-brand__text"><p class="h1-brand__nome">${nome}</p><p class="h1-brand__sub">${sub}</p></div></div>
    <div class="h1-tag"><b>${esc(tagTitulo)}</b><small>${esc(tagSub)}</small></div>
  </div>
  <hr class="h1-rule" />
</div>`;
}

module.exports = { META, render, css };
