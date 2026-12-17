/**
 * Tema e folha de estilo do documento 3.001.
 *
 * Só o PDF passa por aqui. Na Tela quem pinta é o CSS do frontend — o
 * `montarFragmento()` recusa qualquer `<style>`, justamente para o estilo do
 * papel não vazar para o navegador.
 *
 * O tema (cores e marca do escritório) vem do serviço de PDF da plataforma, o
 * mesmo que a 2.001 usa: é identidade do tenant, não desenho de documento.
 * Já a folha de estilo é escrita aqui, do zero — nada de `cssDocumento()`, que
 * carrega o CSS do documento antigo.
 *
 * Cada bloco traz o próprio CSS e entrega em `extras`. Assim o estilo de um
 * bloco nasce e morre junto do arquivo dele, sem folha central engordando a
 * cada bloco novo.
 */
'use strict';

const path = require('path');
const docPdf = require('../../cps/escritorio-documento-pdf.service');
const estilosCompartilhados = require('./estilos-compartilhados-v3');

/** Marca-d'água do estudo: logo da plataforma, nunca a do cliente. */
const LOGO_CI = path.resolve(__dirname, '../../../../public/logo-nexo.svg');

/** Escape de HTML. Todo bloco escreve texto de cliente por aqui. */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Cores e marca do escritório. `tenantSlug` obrigatório: sem tenant não há identidade. */
async function resolverTema(tenantSlug) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  if (!slug) throw new Error('DOCUMENTO_V3_TEMA_TENANT_AUSENTE');
  const tema = await docPdf.getPdfTheme(slug);
  if (!tema) throw new Error(`DOCUMENTO_V3_TEMA_NAO_RESOLVIDO: ${slug}`);
  return Object.freeze({ ...tema, _tenantSlug: slug });
}

/** Variáveis de cor do tenant, no `:root` do documento. */
function cssVars(tema) {
  return docPdf.cssThemeVars(tema);
}

/**
 * Marca-d'água: logo do escritório, leve, em todas as folhas.
 * A classe `rt3-marca-dagua` é a mesma que a trava do fragmento procura — se
 * um dia isto escapar para a Tela, quebra em teste.
 */
function marcaDaguaHtml() {
  const logo = docPdf.logoDataUriFromPath(LOGO_CI);
  if (!logo) throw new Error('DOCUMENTO_V3_LOGO_CI_AUSENTE');
  return `<div class="rt3-marca-dagua" aria-hidden="true"><img src="${logo}" alt=""></div>`;
}

/** Base A4 do documento. Tudo que é específico de bloco entra por `extras`. */
const CSS_BASE = `
/* Geometria herdada da 2.001: a folha não cria uma segunda margem externa.
   Header e corpo controlam o respiro horizontal dentro dos 210 mm. */
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font-family:Inter,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:11px;line-height:1.5;color:var(--ink,#1f2733);background:#fff}

/* Marca-d'água: fixa, atrás do conteúdo, invisível em tela. */
.rt3-marca-dagua{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:0}
.rt3-marca-dagua img{width:260px;height:260px;object-fit:contain;opacity:.022;filter:grayscale(1)}
@media screen{.rt3-marca-dagua{display:none}}

/* Conteúdo sempre acima da marca-d'água. */
.rt3-doc{position:relative;z-index:1;width:210mm;min-height:297mm;margin:0 auto}
.rt3-corpo{display:block;padding:20px 20px 4px}
.rt3-sep{height:0;margin:18px 0;border:0;border-top:1px solid #e1e5eb}

/* A 2.001 protege linhas e componentes pontuais, não o capítulo inteiro.
   Travar todo bloco empurrava grandes áreas para a folha seguinte. */
.rt3-bloco{margin:0}
.rt3-quebra{break-before:page;page-break-before:always}
`;

/**
 * Folha completa do PDF: variáveis do tenant + base A4 + CSS dos blocos.
 * @param {object} tema  vindo de `resolverTema`
 * @param {string[]} [extras]  CSS que cada bloco declara
 */
function cssPdf(tema, extras = [], cssApresentacao = '') {
  if (!tema) throw new Error('DOCUMENTO_V3_TEMA_AUSENTE');
  const doBloco = (Array.isArray(extras) ? extras : [])
    .map((c) => String(c || '').trim())
    .filter(Boolean)
    .join('\n');
  return `${cssVars(tema)}\n${CSS_BASE}\n${estilosCompartilhados.css()}\n${doBloco}\n${cssApresentacao}`;
}

module.exports = {
  esc,
  resolverTema,
  cssVars,
  cssPdf,
  marcaDaguaHtml,
  CSS_BASE,
  LOGO_CI,
};
