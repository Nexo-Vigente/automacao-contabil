/**
 * PDF da prévia PGDAS-D — identidade do escritório por request, papel claro e cards dinâmicos.
 */
const PDFDocument = require('pdfkit');
const empresasService = require('../../services/empresas.service');
const { getPdfTheme } = require('../cps/escritorio-documento-pdf.service');
const { drawBrandHeaderPdfKit } = require('../cps/pdfkit-brand-header');

const PGDAS_TRIBUTOS = {
  1001: 'IRPJ',
  1002: 'CSLL',
  1004: 'COFINS',
  1005: 'PIS',
  1006: 'INSS/CPP',
  1007: 'ICMS',
  1008: 'IPI',
  1010: 'ISS',
};
const PGDAS_TRIBUTOS_ORDEM = [1001, 1002, 1004, 1005, 1006, 1007, 1008, 1010];

// Escopo exclusivo de cada PDF: requisições concorrentes não compartilham marca.
function criarRenderizador(theme) {
  const COR_PAGE_BG = '#ffffff';
  const COR_GOLD = theme.titleSafe;
  const COR_GREEN = theme.titleSafe;
  const COR_CARD = '#ffffff';
  const COR_BORDER = '#dde2e7';
  const COR_TABLE_HEAD = '#edf0f3';
  const COR_TABLE_ROW = '#ffffff';
  const COR_TABLE_ROW_ALT = '#f6f8fa';
  const COR_TABLE_TOTAL = '#edf0f3';
  const COR_TEXT = '#202936';
  const COR_MUTED = '#596575';

  const MARGIN = 26;
  const GAP = 8;
  const PAD = 10;

  function formatCnpj(cnpj) {
    const d = String(cnpj || '').replace(/\D/g, '');
    if (d.length !== 14) return cnpj || '—';
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }

  function formatMoeda(v) {
    const n = Number(v);
    if (Number.isNaN(n)) return '—';
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatPct(v, digits = 2) {
    if (v == null || v === '') return '—';
    const n = Number(v);
    if (Number.isNaN(n)) return '—';
    return `${(n * 100).toFixed(digits).replace('.', ',')}%`;
  }

  function formatPaLabel(pa) {
    const s = String(pa || '').replace(/\D/g, '').slice(0, 6);
    if (s.length !== 6) return '—';
    return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
  }

  function formatFaixaAte(v) {
    if (v == null || v === '') return '—';
    const n = Number(v);
    if (Number.isNaN(n)) return '—';
    if (n >= 4800000) return 'Acima de 4,8 mi';
    return `Até ${formatMoeda(n)}`;
  }

  function formatCompetencia(c) {
    const s = String(c || '').replace(/\D/g, '').slice(0, 6);
    if (s.length !== 6) return c || '—';
    return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
  }

  function montarTabelaTributos(valoresDevidos) {
    const mapa = new Map();
    (valoresDevidos || []).forEach((v) => {
      mapa.set(Number(v.codigoTributo), Number(v.valor) || 0);
    });
    const linhas = PGDAS_TRIBUTOS_ORDEM.map((cod) => ({
      codigo: cod,
      nome: PGDAS_TRIBUTOS[cod] || String(cod),
      valor: mapa.get(cod) ?? 0,
    }));
    const total = linhas.reduce((s, l) => s + l.valor, 0);
    return { linhas, total };
  }

  function textH(doc, text, width, font = 'Helvetica', size = 7.5) {
    doc.font(font).fontSize(size);
    return doc.heightOfString(String(text ?? ''), { width });
  }

  function drawCard(doc, x, y, w, h) {
    doc.save();
    doc.roundedRect(x, y, w, h, 5).fill(COR_CARD);
    doc.roundedRect(x, y, w, h, 5).lineWidth(0.6).stroke(COR_BORDER);
    doc.restore();
  }

  function drawSectionTitle(doc, x, y, title) {
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(COR_GREEN);
    doc.text(title, x, y);
    return y + 13;
  }

  /** Tabela com cabeçalho, bordas e linhas zebradas. */
  function measureStyledTable(rowCount, headerH = 15, rowH = 13) {
    return headerH + rowCount * rowH + 2;
  }

  function drawStyledTable(doc, x, y, w, colWidths, headers, rows, opts = {}) {
    const headerH = opts.headerH ?? 15;
    const rowH = opts.rowH ?? 13;
    const totalH = headerH + rows.length * rowH;
    const highlightLastCol = opts.highlightLastCol === true;

    doc.save();
    doc.roundedRect(x, y, w, totalH, 3).clip();
    doc.rect(x, y, w, headerH).fill(COR_TABLE_HEAD);
    rows.forEach((_, ri) => {
      const ry = y + headerH + ri * rowH;
      doc.rect(x, ry, w, rowH).fill(ri % 2 === 0 ? COR_TABLE_ROW : COR_TABLE_ROW_ALT);
    });
    doc.restore();

    doc.save();
    doc.roundedRect(x, y, w, totalH, 3).lineWidth(0.5).stroke(COR_BORDER);
    let ox = x;
    colWidths.forEach((cw, i) => {
      if (i > 0) {
        doc.moveTo(ox, y).lineTo(ox, y + totalH).stroke(COR_BORDER);
      }
      ox += cw;
    });
    doc.moveTo(x, y + headerH).lineTo(x + w, y + headerH).stroke(COR_BORDER);
    rows.forEach((_, ri) => {
      const ly = y + headerH + (ri + 1) * rowH;
      if (ri < rows.length - 1) {
        doc.moveTo(x, ly).lineTo(x + w, ly).stroke(COR_BORDER);
      }
    });
    doc.restore();

    ox = x;
    headers.forEach((h, i) => {
      const isLast = i === headers.length - 1;
      doc.font('Helvetica-Bold').fontSize(6).fillColor(isLast && highlightLastCol ? COR_GOLD : COR_MUTED);
      doc.text(h, ox + 3, y + 4, { width: colWidths[i] - 6, align: 'center' });
      ox += colWidths[i];
    });

    rows.forEach((row, ri) => {
      let cx = x;
      row.forEach((cell, ci) => {
        const isLast = ci === row.length - 1;
        const isHighlight = highlightLastCol && isLast;
        const isMonthCol = opts.rbt12Pairs && ci % 2 === 0;
        const isEmpty = !cell || cell === '';
        if (isHighlight) {
          doc.save();
          doc.rect(cx, y + headerH + ri * rowH, colWidths[ci], rowH).fill(COR_TABLE_TOTAL);
          doc.restore();
        }
        if (isEmpty) {
          cx += colWidths[ci];
          return;
        }
        doc
          .font(isHighlight || !isMonthCol ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(isHighlight ? 7.5 : 6.5);
        doc.fillColor(isHighlight ? COR_GOLD : isMonthCol ? COR_MUTED : COR_TEXT);
        const align = opts.centerAll || !isMonthCol ? 'center' : 'center';
        doc.text(String(cell), cx + 3, y + headerH + ri * rowH + 3, {
          width: colWidths[ci] - 6,
          align,
        });
        cx += colWidths[ci];
      });
    });

    return y + totalH;
  }

  /** Grade RBT12: pares Mês | Receita em N colunas. */
  function buildRbt12TableRows(detalhe) {
    const lista = (detalhe || []).slice(0, 12);
    const pairsPerRow = 3;
    const rows = [];
    for (let i = 0; i < lista.length; i += pairsPerRow) {
      const chunk = lista.slice(i, i + pairsPerRow);
      const row = [];
      chunk.forEach((item) => {
        row.push(formatCompetencia(item.competencia), formatMoeda(item.valor));
      });
      while (row.length < pairsPerRow * 2) row.push('', '');
      rows.push(row);
    }
    return rows;
  }

  function rbt12ColWidths(w) {
    const pairW = w / 3;
    return [pairW * 0.38, pairW * 0.62, pairW * 0.38, pairW * 0.62, pairW * 0.38, pairW * 0.62];
  }

  function rbt12Headers() {
    return ['Mês', 'Receita', 'Mês', 'Receita', 'Mês', 'Receita'];
  }

  function measureRbt12Table(detalhe) {
    const rows = buildRbt12TableRows(detalhe);
    return measureStyledTable(rows.length, 14, 12);
  }

  function drawKvRow(doc, x, y, w, label, value) {
    const labelW = w * 0.42;
    const valueW = w * 0.56;
    const valueX = x + w * 0.44;
    const lh = textH(doc, label, labelW, 'Helvetica', 7);
    const vh = textH(doc, value, valueW, 'Helvetica-Bold', 7.5);
    const rowH = Math.max(lh, vh, 9) + 7;

    doc.font('Helvetica').fontSize(7).fillColor(COR_MUTED);
    doc.text(label, x, y, { width: labelW });
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(COR_TEXT);
    doc.text(String(value ?? '—'), valueX, y, { width: valueW, align: 'right' });
    doc.save();
    doc.strokeColor(COR_BORDER).lineWidth(0.4);
    doc.moveTo(x, y + rowH - 4).lineTo(x + w, y + rowH - 4).stroke();
    doc.restore();
    return y + rowH;
  }

  function measureResumoRows(doc, w, items) {
    let h = 13;
    items.forEach(({ label, value }) => {
      const labelW = w * 0.42;
      const valueW = w * 0.56;
      const lh = textH(doc, label, labelW, 'Helvetica', 7);
      const vh = textH(doc, value, valueW, 'Helvetica-Bold', 7.5);
      h += Math.max(lh, vh, 9) + 7;
    });
    return h + PAD;
  }

  function renderResumo(doc, x, y, w, items) {
    let cy = drawSectionTitle(doc, x, y, 'Resumo da Declaração');
    items.forEach(({ label, value }) => {
      cy = drawKvRow(doc, x, cy, w, label, value);
    });
    return cy;
  }

  function measureMemoriaBlock(doc, w, mem) {
    let h = 13;
    if (mem.detalheRbt12?.length) {
      h += 8 + measureRbt12Table(mem.detalheRbt12) + 10;
    } else {
      h += 22;
    }
    if (mem.aliquotaEfetiva != null && mem.rbt12 > 0) {
      h += 10;
      h += textH(doc, '(RBT12 × Alíq. nominal - Parcela a deduzir) ÷ RBT12', w, 'Helvetica', 6.5) + 2;
      const formula = `(${formatMoeda(mem.rbt12)} × ${formatPct(mem.aliquotaNominal, 4)} - ${formatMoeda(mem.parcelaADeduzir)}) ÷ ${formatMoeda(mem.rbt12)} = ${formatPct(mem.aliquotaEfetiva)}`;
      h += textH(doc, formula, w, 'Helvetica', 6.5) + 4;
      h += 11;
    }
    return h + PAD;
  }

  function renderMemoria(doc, x, y, w, mem, totalReceita) {
    let my = drawSectionTitle(doc, x, y, 'Memória de cálculo');
    doc.font('Helvetica-Bold').fontSize(6.5).fillColor(COR_GOLD);
    doc.text('RBT12 — 12 meses anteriores', x, my);
    my += 9;

    if (mem.detalheRbt12?.length) {
      const rbtRows = buildRbt12TableRows(mem.detalheRbt12);
      my = drawStyledTable(doc, x, my, w, rbt12ColWidths(w), rbt12Headers(), rbtRows, {
        headerH: 14,
        rowH: 12,
        centerAll: true,
        rbt12Pairs: true,
      });
      my += 4;
    } else if (mem.rbt12Projetado) {
      doc.font('Helvetica').fontSize(6.5).fillColor(COR_MUTED);
      doc.text(`Projeção anualizada = ${formatMoeda(mem.rbt12)}`, x, my, { width: w });
      my += 12;
    } else {
      doc.font('Helvetica').fontSize(6.5).fillColor(COR_MUTED);
      doc.text(`Total = ${formatMoeda(mem.rbt12)}`, x, my, { width: w });
      my += 12;
    }

    doc.save();
    doc.roundedRect(x, my, w, 14, 3).fill(COR_TABLE_HEAD);
    doc.roundedRect(x, my, w, 14, 3).lineWidth(0.5).stroke(COR_GOLD);
    doc.font('Helvetica-Bold').fontSize(7).fillColor(COR_GOLD);
    doc.text(`RBT12 = ${formatMoeda(mem.rbt12)}`, x + 6, my + 4, { width: w - 12, align: 'center' });
    doc.restore();
    my += 18;

    if (mem.aliquotaEfetiva != null && mem.rbt12 > 0) {
      my = drawSectionTitle(doc, x, my, 'Alíquota efetiva');
      const subtAliq = '(RBT12 × Alíq. nominal - Parcela a deduzir) ÷ RBT12';
      doc.font('Helvetica').fontSize(6.5).fillColor(COR_MUTED);
      doc.text(subtAliq, x, my, { width: w });
      my += textH(doc, subtAliq, w, 'Helvetica', 6.5) + 2;
      const formula = `(${formatMoeda(mem.rbt12)} × ${formatPct(mem.aliquotaNominal, 4)} - ${formatMoeda(mem.parcelaADeduzir)}) ÷ ${formatMoeda(mem.rbt12)} = ${formatPct(mem.aliquotaEfetiva)}`;
      doc.text(formula, x, my, { width: w });
      my += textH(doc, formula, w, 'Helvetica', 6.5) + 3;
      if (totalReceita > 0 && mem.dasEstimado != null) {
        doc.font('Helvetica-Bold').fontSize(7).fillColor(COR_GOLD);
        doc.text(
          `DAS estimado: ${formatMoeda(totalReceita)} × ${formatPct(mem.aliquotaEfetiva)} = ${formatMoeda(mem.dasEstimado)}`,
          x,
          my,
          { width: w }
        );
        my += 10;
      }
    }
    return my;
  }

  function gerarBufferPdf(dados) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true });
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const innerW = pageW - MARGIN * 2;

      const empresa = dados.empresa || {};
      const mem = dados.memoriaCalculo || {};
      const pa = dados.periodoApuracao;
      const tipoDecl = Number(dados.tipoDeclaracao) === 2 ? 'Retificadora' : 'Original';
      const totalReceita = dados.semAtividade
        ? 0
        : Number(dados.receitaInterno || 0) + Number(dados.receitaExterno || 0);
      const tabela = montarTabelaTributos(dados.valoresDevidos);

      doc.rect(0, 0, pageW, pageH).fill(COR_PAGE_BG);

      const headerH = drawBrandHeaderPdfKit(doc, {
        corBarra: theme.surface, corGold: theme.gold,
        marca: theme.marca, subtitulo: theme.subtitulo, logoPath: theme.logo_path,
      }, pageW);
      doc.font('Helvetica-Bold').fontSize(14).fillColor(COR_GOLD);
      doc.text('PGDAS-D | Prévia da declaração', MARGIN, headerH + 4, { width: innerW });
      const empresaNome = empresa.razao_social || empresa.razaoSocial || '—';
      doc.font('Helvetica-Bold').fontSize(9).fillColor(COR_TEXT);
      const empresaY = headerH + 26;
      doc.text(empresaNome, MARGIN, empresaY, { width: innerW });
      const empresaH = textH(doc, empresaNome, innerW, 'Helvetica-Bold', 9);
      doc.font('Helvetica').fontSize(8).fillColor(COR_MUTED);
      doc.text(`${formatCnpj(empresa.cnpj)}   |   PA ${formatPaLabel(pa)}`, MARGIN, empresaY + empresaH + 5, { width: innerW });

      let y = empresaY + empresaH + 23;
      const bannerH = 16;
      doc.roundedRect(MARGIN, y, innerW, bannerH, 3).fill('#fef3c7');
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor('#92400e');
      doc.text('Documento de conferência — não transmitido à Receita Federal', MARGIN, y + 5, {
        width: innerW,
        align: 'center',
      });
      y += bannerH + GAP;

      const resumoItems = [
        { label: 'Período de apuração', value: formatPaLabel(pa) },
        { label: 'Tipo de declaração', value: tipoDecl },
        { label: 'Regime de apuração', value: dados.regimeApuracao || 'Competência' },
        { label: 'Receita bruta (RPA)', value: formatMoeda(totalReceita) },
      ];
      if (mem.rbt12 != null) {
        resumoItems.push({
          label: mem.rbt12Projetado ? 'RBT12 (projetado)' : 'RBT12',
          value: formatMoeda(mem.rbt12),
        });
      }
      if (mem.anexoEfetivo) {
        resumoItems.push({
          label: 'Anexo / Faixa',
          value: `Anexo ${mem.anexoEfetivo} · ${mem.faixa}ª (${formatFaixaAte(mem.rbt12Ate)})`,
        });
      }
      if (mem.aliquotaNominal != null) {
        resumoItems.push({ label: 'Alíquota nominal', value: formatPct(mem.aliquotaNominal, 4) });
      }
      if (mem.aliquotaEfetiva != null) {
        resumoItems.push({ label: 'Alíquota efetiva', value: formatPct(mem.aliquotaEfetiva) });
      }
      if (mem.temFatorR && mem.fatorR != null) {
        const frExtra =
          mem.anexoEfetivo === 'III' && mem.anexo === 'V' ? ' · Anexo III' : '';
        resumoItems.push({ label: 'Fator R', value: `${formatPct(mem.fatorR, 1)}${frExtra}` });
      }
      if (dados.atividadeLabel) {
        resumoItems.push({
          label: 'Atividade',
          value: `${dados.atividadeLabel}: ${formatMoeda(dados.receitaAtividade)}`,
        });
      }
      if (Number(dados.folhaSalario) > 0) {
        resumoItems.push({ label: 'Folha de salários', value: formatMoeda(dados.folhaSalario) });
      }

      const colW = (innerW - GAP) / 2;
      const leftX = MARGIN + PAD;
      const rightX = MARGIN + colW + GAP + PAD;
      const contentW = colW - PAD * 2;

      const resumoH = measureResumoRows(doc, contentW, resumoItems);
      const memH = measureMemoriaBlock(doc, contentW, mem);
      const rowH = Math.max(resumoH, memH);

      drawCard(doc, MARGIN, y, colW, rowH);
      drawCard(doc, MARGIN + colW + GAP, y, colW, rowH);
      renderResumo(doc, leftX, y + PAD, contentW, resumoItems);
      renderMemoria(doc, rightX, y + PAD, contentW, mem, totalReceita);
      y += rowH + GAP;

      if (mem.tabelaFaixas?.length) {
        const rowTab = 11;
        const tabH = 13 + 12 + mem.tabelaFaixas.length * rowTab + PAD;
        drawCard(doc, MARGIN, y, innerW, tabH);
        let ty = y + PAD;
        ty = drawSectionTitle(doc, MARGIN + PAD, ty, `Tabela Simples Nacional — Anexo ${mem.anexoEfetivo}`);
        const cols = [28, innerW * 0.38, innerW * 0.18, innerW * 0.22];
        const tx = MARGIN + PAD;
        doc.font('Helvetica-Bold').fontSize(6).fillColor(COR_MUTED);
        ['Faixa', 'RBT12 até', 'Alíq. nom.', 'Parcela ded.'].forEach((h, i) => {
          const ox = tx + cols.slice(0, i).reduce((a, b) => a + b, 0);
          doc.text(h, ox, ty, { width: cols[i] - 4 });
        });
        ty += 10;
        mem.tabelaFaixas.forEach((f) => {
          if (f.enquadrado) {
            doc.save();
            doc.rect(tx, ty - 1, innerW - PAD * 2, rowTab).fill(COR_TABLE_HEAD);
            doc.restore();
          }
          doc.font(f.enquadrado ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.5);
          doc.fillColor(f.enquadrado ? COR_GOLD : COR_TEXT);
          const vals = [
            `${f.faixa}ª`,
            formatFaixaAte(f.rbt12Ate),
            formatPct(f.aliquotaNominal, 4),
            formatMoeda(f.parcelaADeduzir),
          ];
          vals.forEach((v, i) => {
            const ox = tx + cols.slice(0, i).reduce((a, b) => a + b, 0);
            doc.text(v, ox, ty + 1, { width: cols[i] - 4 });
          });
          ty += rowTab;
        });
        y += tabH + GAP;
      }

      if (tabela.linhas.length) {
        const kw = innerW - PAD * 2;
        const tx = MARGIN + PAD;
        let extraH = 0;
        if (mem.aliquotaSobreReceita > 0) extraH += 10;
        const tabValH = 13 + extraH + measureStyledTable(1, 16, 16) + PAD;
        drawCard(doc, MARGIN, y, innerW, tabValH);
        let vy = y + PAD;
        vy = drawSectionTitle(doc, tx, vy, 'Valores devidos');
        if (mem.aliquotaSobreReceita > 0) {
          doc.font('Helvetica').fontSize(6.5).fillColor(COR_MUTED);
          doc.text(
            `Alíquota sobre a receita do mês: ${formatPct(mem.aliquotaSobreReceita)}`,
            tx,
            vy
          );
          vy += 10;
        }
        const headers = [...tabela.linhas.map((l) => l.nome), 'TOTAL'];
        const valores = [...tabela.linhas.map((l) => formatMoeda(l.valor)), formatMoeda(tabela.total)];
        const n = headers.length;
        const colWv = headers.map(() => kw / n);
        drawStyledTable(doc, tx, vy, kw, colWv, headers, [valores], {
          headerH: 16,
          rowH: 16,
          highlightLastCol: true,
          centerAll: true,
        });
        y += tabValH + GAP;
      }

      const stamp = new Date().toLocaleString('pt-BR');
      doc.font('Helvetica').fontSize(6).fillColor('#64748b');
      doc.text(`Gerado em ${stamp} · ${theme.nome} · Prévia PGDAS-D`, MARGIN, pageH - 18, {
        width: innerW,
        align: 'center',
      });

      doc.end();
    });
  }

  return gerarBufferPdf;
}

async function gerarPreviaPdf(userId, empresaId, body) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const pa = String(body.periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (pa.length !== 6) {
    const err = new Error('Informe periodoApuracao no formato AAAAMM.');
    err.status = 400;
    throw err;
  }
  if (!body.memoriaCalculo && !body.valoresDevidos?.length && !body.semAtividade) {
    const err = new Error('Calcule a prévia antes de gerar o PDF.');
    err.status = 400;
    throw err;
  }

  const theme = await getPdfTheme(); // tenant autenticado; nunca recebido do body
  const buffer = await criarRenderizador(theme)({
    ...body,
    empresa,
    periodoApuracao: pa,
  });

  const { nomeArquivoCompetencia, TIPOS } = require('../../utils/nomeArquivoFiscal');

  return {
    buffer,
    nomeArquivo: nomeArquivoCompetencia(TIPOS.PGDAS_PREVIA, empresa, pa),
  };
}

module.exports = { gerarPreviaPdf };
