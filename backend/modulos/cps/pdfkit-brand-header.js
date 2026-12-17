/**
 * Cabeçalho PDFKit padronizado — igual ao brand HTML dos PDFs CPS/Reforma.
 * Logo altura 52px (object-fit contain) + marca linha 1 (branco) + linha 2 (dourado),
 * texto verticalmente centrado na mesma faixa do logo (align-items: center).
 */
const fs = require('fs');
const { contrastOn, isLightColor } = require('./pdf-brand-contrast');

const LOGO_H = 52;
const LOGO_MAX_W = 140;
const PAD_X = 48;
const PAD_Y = 8;
/** Altura total da barra (padding + logo). */
const BRAND_HEADER_H = PAD_Y * 2 + LOGO_H;

/**
 * @param {import('pdfkit')} doc
 * @param {object} tema — corBarra, corGold, marca, subtitulo, logoPath
 * @param {number} pageW
 * @returns {number} y após o header (+ folga)
 */
function drawBrandHeaderPdfKit(doc, tema, pageW) {
  const barra = tema.corBarra || tema.navy || '#15223f';
  const gold = tema.corGold || tema.corHighlight || tema.gold || '#c6a23a';
  const linha1 = String(tema.marca || tema.headerTitulo || 'MARCA').trim();
  const linha2 = String(tema.subtitulo || '').trim();
  const logoPath = tema.logoPath || null;

  doc.save();
  doc.rect(0, 0, pageW, BRAND_HEADER_H).fill(barra);

  let textX = PAD_X;
  // Bloco de texto centrado na faixa do logo (mesmo padrão HTML .brand align-items:center).
  const line1H = 12;
  const line2H = 9;
  const gapLinhas = 3;
  const textBlockH = linha2 ? line1H + gapLinhas + line2H : line1H;
  const textTop = PAD_Y + (LOGO_H - textBlockH) / 2;

  if (logoPath && fs.existsSync(logoPath)) {
    try {
      const img = doc.openImage(logoPath);
      const ratio = img.width / Math.max(img.height, 1);
      let w = LOGO_H * ratio;
      let h = LOGO_H;
      if (w > LOGO_MAX_W) {
        w = LOGO_MAX_W;
        h = LOGO_MAX_W / ratio;
      }
      const logoY = PAD_Y + (LOGO_H - h) / 2;
      doc.image(img, PAD_X, logoY, { width: w, height: h });
      textX = PAD_X + w + 12;
    } catch (_) {
      /* sem logo — só texto */
    }
  }

  const fg = contrastOn(barra);
  let linha2Cor = gold;
  if (String(gold).toLowerCase() === String(barra).toLowerCase() || (isLightColor(barra) && isLightColor(gold))) {
    linha2Cor = isLightColor(barra) ? '#5a6473' : '#c8d4d6';
  }
  doc.fillColor(fg).font('Helvetica-Bold').fontSize(11);
  doc.text(linha1, textX, textTop, {
    width: pageW - textX - PAD_X,
    lineBreak: false,
    ellipsis: true,
  });

  if (linha2) {
    doc.fillColor(linha2Cor).font('Helvetica-Bold').fontSize(7.5);
    doc.text(linha2.toUpperCase(), textX, textTop + line1H + gapLinhas, {
      width: pageW - textX - PAD_X,
      characterSpacing: 1.1,
      lineBreak: false,
      ellipsis: true,
    });
  }

  // Filete dourado sob a barra (igual .goldrule dos HTML)
  doc.rect(0, BRAND_HEADER_H, pageW, 2).fill(gold);
  doc.restore();

  return BRAND_HEADER_H + 10;
}

module.exports = {
  drawBrandHeaderPdfKit,
  BRAND_HEADER_H,
  LOGO_H,
};
