/**
 * PDF dos demonstrativos contábeis.
 * Dois layouts: `dominio` (modelo do Balancete Domínio) e `ci` (leitura na tela).
 */
const PDFDocument = require('pdfkit');
const cpsService = require('../cps/cps.service');
const formatCnpj = (c) => cpsService.formatCnpj(c);
const relatorioDominio = require('./relatorio-dominio.service');
const { parsePeriodoRelatorio } = require('./relatorio-periodo.helpers');
const { nomeArquivoContabil } = require('../../utils/nomeArquivoFiscal');
const marcaSvc = require('../cps/marca-escritorio.service');
const { resolvePdfBrandPalette } = require('../cps/pdf-brand-contrast');
const empresaSociosService = require('../../services/empresa-socios.service');
const documentoPdfService = require('../cps/escritorio-documento-pdf.service');
const relatoriosFormais = require('./relatorios-formais/relatorios-formais.service');

const MARGIN = 36;
const COR_TITULO = '#082f5c';
const COR_LINHA = '#d1d5db';
const COR_LINHA_FORTE = '#9ca3af';
const COR_HEADER_BG = '#eef2f7';
const COR_GRUPO_BG = '#f8fafc';
const COR_SUBTOTAL_BG = '#e8eef5';
const COR_ZEBRA = '#fafbfc';
const ROW_GAP = 2;
const MIN_ROW_H = 9;
const DRE_PAD_H = 6;
const HEADER_H = 78;
// Sem rodapé institucional repetido: a área final pertence somente à nota de
// responsabilidade e às assinaturas.
const FOOTER_H = 0;

function mixHex(a, b = '#ffffff', pesoB = 0.9) {
  const parse = (v) => {
    const h = String(v || '').replace('#', '');
    return /^[0-9a-f]{6}$/i.test(h) ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null;
  };
  const ca = parse(a) || parse(COR_TITULO);
  const cb = parse(b) || [255, 255, 255];
  return `#${ca.map((v, i) => Math.round(v * (1 - pesoB) + cb[i] * pesoB).toString(16).padStart(2, '0')).join('')}`;
}

function temaContabil(marca) {
  const palette = resolvePdfBrandPalette({
    navy: marca?.cor_primaria,
    gold: marca?.cor_barra_topo,
    title: marca?.cor_accent,
  });
  const accent = palette.titleSafe;
  return {
    titulo: accent,
    barra: marca?.cor_barra_topo || palette.plot,
    surface: palette.surface,
    onSurface: palette.onSurface,
    linha: mixHex(accent, '#ffffff', 0.76),
    linhaForte: mixHex(accent, '#ffffff', 0.48),
    headerBg: mixHex(accent, '#ffffff', 0.88),
    grupoBg: mixHex(accent, '#ffffff', 0.94),
    subtotalBg: mixHex(accent, '#ffffff', 0.83),
    subcontaBg: mixHex(accent, '#ffffff', 0.975),
  };
}

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '0,00';
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatCpf(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 11) return String(v || '').trim() || '—';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatDataPt(data) {
  if (!data) return '—';
  const s = String(data);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = data instanceof Date ? data : new Date(data);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  }
  return s.slice(0, 10);
}

function pdfBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function round2(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

function ehDominio(modelo) {
  return String(modelo || 'dominio').toLowerCase() !== 'ci';
}

function nomeEscritorio(marca) {
  if (!marca) return '';
  return [marca.marca_linha1, marca.marca_linha2].filter(Boolean).join(' ')
    || marca.razao_social
    || '';
}

async function carregarIdentidadePdf(empresaId) {
  const { resolverContadorEscritorio } = require('../cps/contador-escritorio.service');
  const contador = await resolverContadorEscritorio();
  let marca = null;
  try {
    marca = await marcaSvc.loadMarcaEscritorio();
  } catch {
    marca = null;
  }
  let socio = null;
  try {
    const socios = await empresaSociosService.listarPorEmpresa(empresaId);
    const row = (socios || []).find((s) => s.nome);
    if (row) {
      socio = { nome: String(row.nome).trim(), cpf: formatCpf(row.cpf) };
    }
  } catch {
    socio = null;
  }
  return {
    contador,
    socio,
    escritorio: nomeEscritorio(marca),
    logoPath: marca?.logo_path || null,
    tema: temaContabil(marca),
  };
}

function criarDoc(layout) {
  return new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    layout,
    bufferPages: true,
  });
}

function drawCabecalhoDominio(doc, ctx, folha) {
  const w = doc.page.width - MARGIN * 2;
  const agora = ctx.agora || new Date();
  const y0 = MARGIN;
  const colDir = 168;
  const xDir = MARGIN + w - colDir;

  const tema = ctx.tema || temaContabil(null);
  let xMarca = MARGIN;
  if (ctx.logoPath) {
    try {
      doc.image(ctx.logoPath, MARGIN, y0 - 3, { fit: [64, 28], align: 'left', valign: 'center' });
      xMarca += 70;
    } catch { /* logo inválido: mantém cabeçalho textual */ }
  }
  doc.font('Helvetica').fontSize(7.5).fillColor('#374151');
  doc.text('Empresa:', xMarca, y0, { width: 52 });
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
  doc.text(ctx.empresa.razaoSocial || '—', xMarca + 52, y0, { width: w - colDir - (xMarca - MARGIN) - 60 });

  doc.font('Helvetica').fontSize(7.5).fillColor('#374151');
  doc.text('C.N.P.J.:', xMarca, y0 + 14, { width: 52 });
  doc.fillColor('#111827').text(formatCnpj(ctx.empresa.cnpj), xMarca + 52, y0 + 14);

  const meta = [
    ['Número livro:', ctx.livro || '0001'],
    ['Folha:', String(folha || 1).padStart(4, '0')],
    ['Emissão:', agora.toLocaleDateString('pt-BR')],
    ['Hora:', agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })],
  ];
  meta.forEach((row, i) => {
    const yy = y0 + i * 10;
    doc.font('Helvetica').fontSize(7).fillColor('#374151');
    doc.text(row[0], xDir, yy, { width: 78 });
    doc.font('Helvetica-Bold').fontSize(7).fillColor('#111827');
    doc.text(row[1], xDir + 78, yy, { width: colDir - 78, align: 'right' });
  });

  doc.font('Helvetica-Bold').fontSize(13).fillColor(tema.titulo);
  doc.text(ctx.titulo, MARGIN, y0 + 42, { width: w, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor('#111827');
  doc.text(`Período: ${ctx.periodo.label}`, MARGIN, y0 + 58, { width: w, align: 'center' });
  doc.rect(MARGIN, y0 + HEADER_H - 10, w, 3).fill(tema.barra);
  return y0 + HEADER_H;
}

function drawCabecalhoCi(doc, ctx) {
  const tema = ctx.tema || temaContabil(null);
  const w = doc.page.width - MARGIN * 2;
  const agora = ctx.agora || new Date();
  let y = MARGIN;
  doc.font('Helvetica').fontSize(8).fillColor('#374151');
  doc.text(`Emissão: ${agora.toLocaleDateString('pt-BR')}`, MARGIN, y, { width: w / 2 });
  doc.text(
    `Hora: ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
    MARGIN + w / 2,
    y,
    { width: w / 2, align: 'right' },
  );
  y += 14;
  doc.font('Helvetica-Bold').fontSize(12).fillColor(tema.titulo);
  doc.text(ctx.titulo, MARGIN, y, { width: w, align: 'center' });
  y += 16;
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
  doc.text(ctx.empresa.razaoSocial, MARGIN, y);
  y += 12;
  doc.font('Helvetica').fontSize(8);
  doc.text(`C.N.P.J.: ${formatCnpj(ctx.empresa.cnpj)}`, MARGIN, y);
  y += 10;
  doc.text(`Período: ${ctx.periodo.label}`, MARGIN, y);
  return y + 16;
}

function yInicioConteudo(modelo) {
  return ehDominio(modelo) ? MARGIN + HEADER_H : MARGIN;
}

function cabecalhoInicial(doc, ctx) {
  if (ehDominio(ctx.modelo)) return yInicioConteudo(ctx.modelo);
  return drawCabecalhoCi(doc, ctx);
}

function finalizarPaginas(doc, ctx) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const folha = i + 1;
    if (ehDominio(ctx.modelo)) {
      drawCabecalhoDominio(doc, ctx, folha);
    }
  }
}

function drawAssinaturas(doc, y, ctx) {
  const w = doc.page.width - MARGIN * 2;
  const colW = Math.min(260, (w - 40) / 2);
  const contador = ctx.contador || {};
  if (!contador.nome || !contador.crc) {
    throw Object.assign(
      new Error('Contador ausente na marca — não é possível assinar o PDF. Cadastre em Config. escritório → Dados.'),
      { status: 422, code: 'CONTADOR_AUSENTE' },
    );
  }
  if (y > doc.page.height - MARGIN - FOOTER_H - 70) {
    doc.addPage();
    y = yInicioConteudo(ctx.modelo);
  }
  y += 18;
  doc.font('Helvetica').fontSize(7).fillColor('#111827');
  doc.text('_'.repeat(42), MARGIN, y, { width: colW });
  doc.font('Helvetica-Bold').text(contador.nome, MARGIN, y + 12, { width: colW });
  doc.font('Helvetica').text(`Reg. no CRC - ${contador.crc}`, MARGIN, y + 22, { width: colW });
  doc.text(`CPF: ${contador.cpf}`, MARGIN, y + 32, { width: colW });

  const x2 = MARGIN + w - colW;
  const socio = ctx.socio;
  doc.text('_'.repeat(42), x2, y, { width: colW });
  if (socio?.nome) {
    doc.font('Helvetica-Bold').text(socio.nome, x2, y + 12, { width: colW });
    doc.font('Helvetica').text(`CPF: ${socio.cpf}`, x2, y + 22, { width: colW });
  } else {
    doc.font('Helvetica').text('Representante legal', x2, y + 12, { width: colW });
  }
  return y + 48;
}

function alturaTexto(doc, texto, largura, fontSize) {
  doc.fontSize(fontSize);
  const h = doc.heightOfString(String(texto || '—'), { width: Math.max(largura, 20), lineBreak: true });
  return Math.max(h, MIN_ROW_H);
}

function desenharLinhaTabela(doc, y, colunas, celulas, opts = {}) {
  const pageBottom = doc.page.height - MARGIN - FOOTER_H - (opts.rodapeReserva || 8);
  let maxH = MIN_ROW_H;
  celulas.forEach((cell, i) => {
    const largura = colunas[i] - (cell.indent || 0);
    doc.font(cell.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(cell.size || 7);
    maxH = Math.max(maxH, alturaTexto(doc, cell.text, largura, cell.size || 7));
  });

  const headerReserve = ehDominio(opts.modelo) ? HEADER_H : 0;
  if (y + maxH > pageBottom) {
    doc.addPage();
    y = MARGIN + headerReserve;
    if (typeof opts.onNovaPagina === 'function') {
      y = opts.onNovaPagina(doc, y);
    }
  }

  const rowH = maxH + ROW_GAP;
  if (opts.bg) doc.rect(MARGIN, y - 1, larguraTabela(colunas), rowH + 1).fill(opts.bg);
  // A barra hierárquica fica no respiro esquerdo, fora da primeira célula.
  // Desenhá-la em MARGIN cobria o primeiro dígito dos códigos (1/2/3/4).
  if (opts.leftBar) doc.rect(MARGIN - 4, y - 1, 2.5, rowH + 1).fill(opts.leftBar);

  let x = MARGIN;
  celulas.forEach((cell, i) => {
    const largura = colunas[i] - (cell.indent || 0);
    doc.font(cell.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(cell.size || 7)
      .fillColor(cell.color || '#111827');
    doc.text(String(cell.text ?? ''), x + (cell.indent || 0), y, {
      width: largura,
      align: cell.align || 'left',
      lineBreak: true,
    });
    x += colunas[i];
  });

  if (opts.bottomLine) {
    doc.moveTo(MARGIN, y + rowH).lineTo(MARGIN + larguraTabela(colunas), y + rowH)
      .strokeColor(opts.bottomLine).lineWidth(0.35).stroke();
  }
  return y + rowH;
}

function desenharCabecalhoColunas(doc, y, colunas, headers, aligns = [], tema = null) {
  const t = tema || temaContabil(null);
  doc.rect(MARGIN, y - 3, larguraTabela(colunas), 15).fill(t.surface);
  doc.font('Helvetica-Bold').fontSize(7).fillColor(t.onSurface);
  let x = MARGIN;
  headers.forEach((h, i) => {
    doc.text(h, x + 3, y, { width: colunas[i] - 6, align: aligns[i] || 'left' });
    x += colunas[i];
  });
  y += 11;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + larguraTabela(colunas), y).strokeColor(t.barra).lineWidth(1).stroke();
  return y + 4;
}

function larguraTabela(colunas) {
  return colunas.reduce((acc, c) => acc + c, 0);
}

function estiloLinhaDre(ln, zebra, tema) {
  const t = tema || temaContabil(null);
  const isGrupo = ln.tipo === 'grupo';
  const isTotal = ln.tipo === 'total' || ln.tipo === 'subtotal';
  const isInfo = ln.tipo === 'info';
  const destaque = Boolean(ln.destaque) || (isTotal && ln.nivel === 0);

  let bg = null;
  if (destaque) bg = t.subtotalBg;
  else if (isGrupo) bg = t.grupoBg;
  else if (isInfo) bg = t.subcontaBg;
  else if (ln.tipo === 'conta' && zebra) bg = t.subcontaBg;

  return {
    bg,
    linhaTopo: isGrupo || destaque,
    linhaBaseForte: destaque,
    padV: destaque ? 5 : isGrupo ? 4 : 3,
  };
}

function desenharCabecalhoTabelaDre(doc, y, colunas, headers, aligns = [], tema = null) {
  const t = tema || temaContabil(null);
  const tableW = larguraTabela(colunas);
  const headerH = 16;
  doc.rect(MARGIN, y, tableW, headerH).fill(t.surface);
  doc.rect(MARGIN, y, tableW, headerH).strokeColor(t.barra).lineWidth(0.8).stroke();

  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(t.onSurface);
  let x = MARGIN + DRE_PAD_H;
  headers.forEach((h, i) => {
    const w = colunas[i] - DRE_PAD_H * 2;
    doc.text(h, x, y + 4, { width: w, align: aligns[i] || 'left' });
    x += colunas[i];
  });

  const yBase = y + headerH;
  doc.moveTo(MARGIN, yBase).lineTo(MARGIN + tableW, yBase).strokeColor(t.barra).lineWidth(1).stroke();
  return yBase;
}

function desenharLinhaDre(doc, y, colunas, ln, opts = {}) {
  const tema = opts.tema || temaContabil(null);
  const tableW = larguraTabela(colunas);
  const pageBottom = doc.page.height - MARGIN - FOOTER_H - (opts.rodapeReserva || 80);
  const isGrupo = ln.tipo === 'grupo';
  const isTotal = ln.tipo === 'total' || ln.tipo === 'subtotal';
  const estilo = estiloLinhaDre(ln, opts.zebra, tema);
  const indent = (ln.nivel || 0) * 10 + (ln.tipo === 'conta' ? 8 : 0);
  const headerReserve = ehDominio(opts.modelo) ? HEADER_H : 0;

  let valorTxt = '';
  if (ln.valor != null) {
    const txt = formatMoeda(Math.abs(ln.valor));
    valorTxt = ln.valor < 0 ? `(${txt})` : txt;
  }

  const celDesc = {
    text: ln.observacao ? `${ln.descricao}\nObs.: ${ln.observacao}` : ln.descricao,
    indent,
    bold: isGrupo || isTotal,
    size: isTotal ? 8 : isGrupo ? 7.5 : 7,
    color: isTotal ? tema.titulo : '#111827',
  };
  const celValor = {
    text: valorTxt,
    align: 'right',
    bold: isTotal,
    size: isTotal ? 8 : 7,
    color: isTotal ? tema.titulo : '#111827',
  };

  doc.font(celDesc.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(celDesc.size);
  const hDesc = alturaTexto(doc, celDesc.text, colunas[0] - DRE_PAD_H * 2 - indent, celDesc.size);
  doc.font(celValor.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(celValor.size);
  const hVal = alturaTexto(doc, celValor.text, colunas[1] - DRE_PAD_H * 2, celValor.size);
  const contentH = Math.max(hDesc, hVal, MIN_ROW_H);
  const rowH = contentH + estilo.padV * 2;

  if (y + rowH > pageBottom) {
    doc.addPage();
    y = MARGIN + headerReserve;
    if (typeof opts.onNovaPagina === 'function') {
      y = opts.onNovaPagina(doc, y);
    }
  }

  if (estilo.linhaTopo) {
    doc.moveTo(MARGIN, y).lineTo(MARGIN + tableW, y).strokeColor(tema.linhaForte).lineWidth(0.5).stroke();
  }
  if (estilo.bg) {
    doc.rect(MARGIN, y, tableW, rowH).fill(estilo.bg);
  }

  let x = MARGIN + DRE_PAD_H;
  doc.font(celDesc.bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(celDesc.size)
    .fillColor(celDesc.color);
  doc.text(String(celDesc.text ?? ''), x + indent, y + estilo.padV, {
    width: colunas[0] - DRE_PAD_H * 2 - indent,
    align: 'left',
    lineBreak: true,
  });

  x = MARGIN + colunas[0] + DRE_PAD_H;
  doc.font(celValor.bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(celValor.size)
    .fillColor(celValor.color);
  doc.text(String(celValor.text ?? ''), x, y + estilo.padV, {
    width: colunas[1] - DRE_PAD_H * 2,
    align: 'right',
    lineBreak: true,
  });

  const yBase = y + rowH;
  doc.moveTo(MARGIN, yBase)
    .lineTo(MARGIN + tableW, yBase)
    .strokeColor(estilo.linhaBaseForte ? tema.linhaForte : tema.linha)
    .lineWidth(estilo.linhaBaseForte ? 0.75 : 0.5)
    .stroke();

  return yBase;
}

function desenharResumoBalancete(doc, y, dados, ctx) {
  const resumo = dados.resumo;
  if (!resumo) return y;
  const w = doc.page.width - MARGIN * 2;
  const colunas = [280, 90, 80, 80, 90];
  const headers = ['Resumo do balancete', 'Saldo atual', 'Débito', 'Crédito', 'Saldo anterior'];
  const aligns = ['left', 'right', 'right', 'right', 'right'];
  const headerReserve = ehDominio(ctx.modelo) ? HEADER_H : 0;

  if (y > doc.page.height - MARGIN - FOOTER_H - 160) {
    doc.addPage();
    y = MARGIN + headerReserve;
  }

  y += 10;
  doc.font('Helvetica-Bold').fontSize(9).fillColor(ctx.tema.titulo);
  doc.text('RESUMO DO BALANCETE', MARGIN, y, { width: w, align: 'center' });
  y += 16;
  y = desenharCabecalhoColunas(doc, y, colunas, headers, aligns, ctx.tema);

  const linhasResumo = [
    ...(resumo.grupos || []),
    { descricao: 'CONTAS DEVEDORAS', ...resumo.contasDevedoras, bold: true },
    { descricao: 'CONTAS CREDORAS', ...resumo.contasCredoras, bold: true },
  ];
  for (const ln of linhasResumo) {
    y = desenharLinhaTabela(doc, y, colunas, [
      { text: ln.descricao, size: 7, bold: Boolean(ln.bold) },
      { text: ln.saldoAtualFmt, align: 'right', size: 7, bold: Boolean(ln.bold) },
      { text: formatMoeda(ln.debito), align: 'right', size: 7 },
      { text: formatMoeda(ln.credito), align: 'right', size: 7 },
      { text: ln.saldoAnteriorFmt, align: 'right', size: 7, bold: Boolean(ln.bold) },
    ], { modelo: ctx.modelo });
  }

  y += 8;
  y = desenharLinhaTabela(doc, y, colunas, [
    { text: 'RESULTADO DO MÊS', size: 8, bold: true, color: ctx.tema.titulo },
    { text: resumo.resultadoMesFmt, align: 'right', size: 8, bold: true, color: ctx.tema.titulo },
    { text: '' }, { text: '' }, { text: '' },
  ], { modelo: ctx.modelo });
  y = desenharLinhaTabela(doc, y, colunas, [
    { text: 'RESULTADO DO EXERCÍCIO', size: 8, bold: true, color: ctx.tema.titulo },
    { text: resumo.resultadoExercicioFmt, align: 'right', size: 8, bold: true, color: ctx.tema.titulo },
    { text: '' }, { text: '' }, { text: '' },
  ], { modelo: ctx.modelo });
  return y;
}

function gerarBalancetePdf(dados, ctx) {
  const doc = criarDoc('landscape');
  const bufPromise = pdfBuffer(doc);
  const dominio = ehDominio(ctx.modelo);
  const colunas = dominio
    ? [42, 248, 92, 78, 70, 70, 78]
    : [90, 268, 78, 70, 70, 78];
  const headers = dominio
    ? ['Código', 'Descrição da conta', 'Classificação', 'Saldo atual', 'Saldo anterior', 'Débito', 'Crédito']
    : ['Código', 'Descrição da conta', 'Saldo ant.', 'Débito', 'Crédito', 'Saldo atual'];
  const aligns = dominio
    ? ['left', 'left', 'left', 'right', 'right', 'right', 'right']
    : ['left', 'left', 'right', 'right', 'right', 'right'];

  let y = cabecalhoInicial(doc, ctx);
  y = desenharCabecalhoColunas(doc, y, colunas, headers, aligns, ctx.tema);
  const onNova = (d, yy) => desenharCabecalhoColunas(d, yy, colunas, headers, aligns, ctx.tema);

  for (const ln of dados.linhas || []) {
    const indent = Math.max(0, (ln.nivel || 1) - 1) * 5;
    const ehSubconta = ln.analitica && ln.referencialCodigo && String(ln.codigo) !== String(ln.referencialCodigo);
    const descricaoBase = ehSubconta ? `- ${ln.descricao}` : ln.descricao;
    const descricaoVisual = ln.observacao ? `${descricaoBase}\nObs.: ${ln.observacao}` : descricaoBase;
    const cells = dominio
      ? [
        { text: String(ln.codigoReduzido || ''), size: 6.5, bold: !ln.analitica },
        { text: descricaoVisual, indent: indent + (ehSubconta ? 4 : 0), size: 6.5, bold: !ln.analitica },
        { text: ln.classificacao || ln.codigo, size: 6.5 },
        { text: ln.saldoAtualFmt, align: 'right', size: 6.5, bold: !ln.analitica },
        { text: ln.saldoAnteriorFmt, align: 'right', size: 6.5 },
        { text: formatMoeda(ln.debito), align: 'right', size: 6.5 },
        { text: formatMoeda(ln.credito), align: 'right', size: 6.5 },
      ]
      : [
        { text: ln.codigo, size: 6.5, bold: !ln.analitica },
        { text: descricaoVisual, indent: indent + (ehSubconta ? 4 : 0), size: 6.5, bold: !ln.analitica },
        { text: ln.saldoAnteriorFmt, align: 'right', size: 6.5 },
        { text: formatMoeda(ln.debito), align: 'right', size: 6.5 },
        { text: formatMoeda(ln.credito), align: 'right', size: 6.5 },
        { text: ln.saldoAtualFmt, align: 'right', size: 6.5, bold: !ln.analitica },
      ];
    const bg = !ln.analitica
      ? (ln.nivel <= 2 ? ctx.tema.subtotalBg : ctx.tema.grupoBg)
      : (ehSubconta ? ctx.tema.subcontaBg : null);
    y = desenharLinhaTabela(doc, y, colunas, cells, {
      modelo: ctx.modelo,
      onNovaPagina: onNova,
      bg,
      leftBar: !ln.analitica ? ctx.tema.barra : (ehSubconta ? ctx.tema.linhaForte : null),
      bottomLine: ctx.tema.linha,
    });
  }

  if (dominio) {
    y = desenharResumoBalancete(doc, y, dados, ctx);
  }
  drawAssinaturas(doc, y, ctx);
  finalizarPaginas(doc, ctx);
  doc.end();
  return bufPromise;
}

function gerarDrePdf(dados, ctx) {
  const doc = criarDoc('portrait');
  const bufPromise = pdfBuffer(doc);
  const dataFim = dados.periodo.label.split(' - ')[1] || dados.periodo.label;
  ctx.titulo = `DEMONSTRAÇÃO DO RESULTADO DO EXERCÍCIO EM ${dataFim}`;
  const colunas = [360, 90];
  const headers = ['Descrição', 'Valor'];
  const headerReserve = ehDominio(ctx.modelo) ? HEADER_H : 0;
  const repeteCabecalhoTabela = (d, yy) => desenharCabecalhoTabelaDre(d, yy, colunas, headers, ['left', 'right'], ctx.tema);

  let y = cabecalhoInicial(doc, ctx);
  y = repeteCabecalhoTabela(doc, y);

  let contaIdx = 0;
  for (const ln of dados.linhas || []) {
    if (ln.tipo === 'conta') contaIdx += 1;
    else if (ln.tipo === 'grupo' && ln.nivel === 0) contaIdx = 0;
    y = desenharLinhaDre(doc, y, colunas, ln, {
      rodapeReserva: 80,
      zebra: ln.tipo === 'conta' && contaIdx % 2 === 0,
      modelo: ctx.modelo,
      tema: ctx.tema,
      onNovaPagina: (d, yy) => {
        const start = yy || (MARGIN + headerReserve);
        return repeteCabecalhoTabela(d, start);
      },
    });
  }

  y = drawAssinaturas(doc, y + 8, ctx);
  finalizarPaginas(doc, ctx);
  doc.end();
  return bufPromise;
}

function gerarBalancoPdf(dados, ctx) {
  if (ehDominio(ctx.modelo)) return gerarBalancoPdfDuasColunas(dados, ctx);

  const doc = criarDoc('landscape');
  const bufPromise = pdfBuffer(doc);
  const dataFim = dados.periodo.label.split(' - ')[1] || dados.periodo.label;
  ctx.titulo = `BALANÇO PATRIMONIAL EM ${dataFim}`;
  const colunas = [90, 52, 300, 80, 100];
  const headers = ['Código', 'Classif.', 'Descrição', 'Nota', `Saldo ${dataFim}`];
  const aligns = ['left', 'left', 'left', 'center', 'right'];

  let y = cabecalhoInicial(doc, ctx);
  y = desenharCabecalhoColunas(doc, y, colunas, headers, aligns, ctx.tema);
  const onNova = (d, yy) => desenharCabecalhoColunas(d, yy, colunas, headers, aligns, ctx.tema);

  const secoes = [
    { titulo: 'ATIVO', tipos: ['A'] },
    { titulo: 'PASSIVO', tipos: ['P'] },
    { titulo: 'PATRIMÔNIO LÍQUIDO', tipos: ['PL'] },
  ];

  for (const sec of secoes) {
    const linhasSec = (dados.linhas || []).filter((l) => sec.tipos.includes(l.tipo));
    if (!linhasSec.length) continue;

    y = desenharLinhaTabela(doc, y, colunas, [
      { text: sec.titulo, bold: true, size: 8, color: ctx.tema.titulo },
      { text: '' }, { text: '' }, { text: '' }, { text: '' },
    ], { modelo: ctx.modelo, onNovaPagina: onNova });

    for (const ln of linhasSec) {
      const indent = Math.max(0, (ln.nivel || 1) - 1) * 5;
      const cells = [
        { text: ln.codigo, size: 6.5, bold: !ln.analitica },
        { text: String(ln.codigo || '').split('.').slice(0, -1).join('.'), size: 6.5 },
        { text: ln.descricao, indent, size: 6.5, bold: !ln.analitica },
        { text: '', align: 'center' },
        { text: ln.saldoAtualFmt, align: 'right', size: 6.5, bold: !ln.analitica },
      ];
      y = desenharLinhaTabela(doc, y, colunas, cells, { modelo: ctx.modelo, onNovaPagina: onNova });
    }
    y += 4;
  }

  y = drawTotaisBalanco(doc, y, colunas, dados, ctx, onNova);
  y = drawAssinaturas(doc, y, ctx);
  finalizarPaginas(doc, ctx);
  doc.end();
  return bufPromise;
}

function drawTotaisBalanco(doc, y, colunas, dados, ctx, onNova) {
  if (dados.resultadoExercicio != null && Math.abs(dados.resultadoExercicio) > 0.005) {
    y = desenharLinhaTabela(doc, y, colunas, [
      { text: '' }, { text: '' },
      {
        text: 'Resultado do exercício (contas 3/4 — ainda não transferido para PL)',
        size: 6.5,
        color: '#6b7280',
        indent: 8,
      },
      { text: '' },
      { text: formatMoeda(dados.resultadoExercicio), align: 'right', size: 6.5, color: '#6b7280' },
    ], { modelo: ctx.modelo, onNovaPagina: onNova });
  }
  y += 6;
  y = desenharLinhaTabela(doc, y, colunas, [
    { text: '' }, { text: '' },
    { text: 'TOTAIS', bold: true, size: 8 },
    { text: '' }, { text: '' },
  ], { modelo: ctx.modelo, onNovaPagina: onNova });
  y = desenharLinhaTabela(doc, y, colunas, [
    { text: '' }, { text: '' },
    { text: 'Total do Ativo', bold: true, size: 7.5 },
    { text: '' },
    { text: formatMoeda(dados.totais?.ativo), align: 'right', bold: true, size: 7.5 },
  ], { modelo: ctx.modelo, onNovaPagina: onNova });
  y = desenharLinhaTabela(doc, y, colunas, [
    { text: '' }, { text: '' },
    { text: 'Total Passivo + Patrimônio Líquido', bold: true, size: 7.5 },
    { text: '' },
    { text: formatMoeda(dados.totais?.passivoMaisPl), align: 'right', bold: true, size: 7.5 },
  ], { modelo: ctx.modelo, onNovaPagina: onNova });
  const diff = round2((dados.totais?.ativo || 0) - (dados.totais?.passivoMaisPl || 0));
  if (Math.abs(diff) > 0.02) {
    y = desenharLinhaTabela(doc, y, colunas, [
      { text: '' }, { text: '' },
      {
        text: `Diferença (Ativo − Passivo−PL): ${formatMoeda(diff)} — verifique transferência do resultado.`,
        size: 6,
        color: '#b45309',
      },
      { text: '' }, { text: '' },
    ], { modelo: ctx.modelo, onNovaPagina: onNova });
  }
  return y;
}

function gerarBalancoPdfDuasColunas(dados, ctx) {
  const doc = criarDoc('landscape');
  const bufPromise = pdfBuffer(doc);
  const dataFim = dados.periodo.label.split(' - ')[1] || dados.periodo.label;
  ctx.titulo = `BALANÇO PATRIMONIAL EM ${dataFim}`;

  const pageW = () => doc.page.width - MARGIN * 2;
  const gap = 16;
  const colW = () => (pageW() - gap) / 2;
  const yMax = () => doc.page.height - MARGIN - FOOTER_H - 80;

  function desenharLinhaCol(x, y, w, ln) {
    const h = 10;
    const valorW = 72;
    const indent = Math.max(0, (ln.nivel || 1) - 1) * 4;
    doc.font(ln.analitica ? 'Helvetica' : 'Helvetica-Bold').fontSize(6.5).fillColor('#111827');
    doc.text(ln.descricao || '', x + indent, y, {
      width: w - valorW - indent - 4,
      height: h,
      ellipsis: true,
    });
    doc.text(ln.saldoAtualFmt || '0,00', x + w - valorW, y, { width: valorW, align: 'right', height: h });
    return y + h;
  }

  function cabecalhoColuna(x, y, w, titulo) {
    doc.rect(x, y, w, 14).fill(ctx.tema.surface);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(ctx.tema.onSurface);
    doc.text(titulo, x + 4, y + 3, { width: w - 8 });
    return y + 16;
  }

  let y = cabecalhoInicial(doc, ctx);
  const xEsq = MARGIN;
  const xDir = () => MARGIN + colW() + gap;
  let yEsq = cabecalhoColuna(xEsq, y, colW(), 'ATIVO');
  let yDir = cabecalhoColuna(xDir(), y, colW(), 'PASSIVO');

  const ativo = (dados.linhas || []).filter((l) => l.tipo === 'A');
  const passivo = [
    ...(dados.linhas || []).filter((l) => l.tipo === 'P'),
    ...(dados.linhas || []).filter((l) => l.tipo === 'PL'),
  ];

  const n = Math.max(ativo.length, passivo.length);
  for (let i = 0; i < n; i += 1) {
    if (yEsq > yMax() || yDir > yMax()) {
      doc.addPage({ size: 'A4', layout: 'landscape', margin: MARGIN });
      y = cabecalhoInicial(doc, ctx);
      yEsq = cabecalhoColuna(xEsq, y, colW(), 'ATIVO');
      yDir = cabecalhoColuna(xDir(), y, colW(), 'PASSIVO');
    }
    if (ativo[i]) yEsq = desenharLinhaCol(xEsq, yEsq, colW(), ativo[i]);
    if (passivo[i]) yDir = desenharLinhaCol(xDir(), yDir, colW(), passivo[i]);
  }

  let yTot = Math.max(yEsq, yDir) + 8;
  if (yTot > yMax()) {
    doc.addPage({ size: 'A4', layout: 'landscape', margin: MARGIN });
    yTot = cabecalhoInicial(doc, ctx);
  }
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#111827');
  doc.text('TOTAL DO ATIVO', xEsq, yTot, { width: colW() - 72 });
  doc.text(formatMoeda(dados.totais?.ativo), xEsq + colW() - 72, yTot, { width: 72, align: 'right' });
  doc.text('TOTAL DO PASSIVO', xDir(), yTot, { width: colW() - 72 });
  doc.text(formatMoeda(dados.totais?.passivoMaisPl), xDir() + colW() - 72, yTot, { width: 72, align: 'right' });

  yTot += 16;
  if (dados.resultadoExercicio != null && Math.abs(dados.resultadoExercicio) > 0.005) {
    doc.font('Helvetica').fontSize(6.5).fillColor('#6b7280');
    doc.text(
      `Resultado do exercício (ainda no razão 3/4): ${formatMoeda(dados.resultadoExercicio)}`,
      xEsq,
      yTot,
      { width: pageW() },
    );
    yTot += 12;
  }
  const diff = round2((dados.totais?.ativo || 0) - (dados.totais?.passivoMaisPl || 0));
  if (Math.abs(diff) > 0.02) {
    doc.font('Helvetica').fontSize(6.5).fillColor('#b45309');
    doc.text(
      `Diferença (Ativo − Passivo−PL): ${formatMoeda(diff)} — transferir resultado para Lucros acumulados.`,
      xEsq,
      yTot,
      { width: pageW() },
    );
    yTot += 12;
  }

  yTot = drawAssinaturas(doc, yTot, ctx);
  finalizarPaginas(doc, ctx);
  doc.end();
  return bufPromise;
}

function gerarRazaoPdf(dados, ctx) {
  const doc = criarDoc('landscape');
  const bufPromise = pdfBuffer(doc);
  const dominio = ehDominio(ctx.modelo);
  ctx.titulo = dados.contaCodigo ? `RAZÃO — ${dados.contaCodigo}` : 'RAZÃO ANALÍTICO';
  const colunas = [58, 248, 70, 70, 78];
  const headers = ['Data', 'Histórico', 'Débito', 'Crédito', 'Saldo'];
  const aligns = ['left', 'left', 'right', 'right', 'right'];

  let y = cabecalhoInicial(doc, ctx);
  const contas = (dados.contas && dados.contas.length)
    ? dados.contas
    : [{
      codigo: dados.contaCodigo || '',
      descricao: '',
      movimentos: dados.movimentos || [],
      debito: 0,
      credito: 0,
      saldoFmt: '',
    }];

  for (const conta of contas) {
    const onNova = (d, yy) => desenharCabecalhoColunas(d, yy, colunas, headers, aligns, ctx.tema);
    y = desenharLinhaTabela(doc, y, colunas, [
      {
        text: `${conta.codigo || ''}  ${conta.descricao || ''}`.trim(),
        bold: true,
        size: 8,
        color: ctx.tema.titulo,
      },
      { text: '' }, { text: '' }, { text: '' }, { text: '' },
    ], { modelo: ctx.modelo });
    y = desenharCabecalhoColunas(doc, y, colunas, headers, aligns, ctx.tema);

    for (const m of conta.movimentos || []) {
      y = desenharLinhaTabela(doc, y, colunas, [
        { text: formatDataPt(m.data), size: 6.5 },
        { text: m.historico || '', size: 6.5 },
        { text: formatMoeda(m.debito), align: 'right', size: 6.5 },
        { text: formatMoeda(m.credito), align: 'right', size: 6.5 },
        { text: dominio ? (m.saldoFmt || formatMoeda(m.saldo)) : formatMoeda(m.saldo), align: 'right', size: 6.5 },
      ], { modelo: ctx.modelo, onNovaPagina: onNova });
    }

    y = desenharLinhaTabela(doc, y, colunas, [
      { text: '', size: 7 },
      { text: 'Totais da conta', bold: true, size: 7 },
      { text: formatMoeda(conta.debito), align: 'right', bold: true, size: 7 },
      { text: formatMoeda(conta.credito), align: 'right', bold: true, size: 7 },
      { text: conta.saldoFmt || formatMoeda(conta.saldo), align: 'right', bold: true, size: 7 },
    ], { modelo: ctx.modelo, onNovaPagina: onNova });
    y += 8;
  }

  y = drawAssinaturas(doc, y, ctx);
  finalizarPaginas(doc, ctx);
  doc.end();
  return bufPromise;
}

async function gerarPdf(userId, empresaId, tipo, periodoQuery) {
  const identidade = await carregarIdentidadePdf(empresaId);
  const modelo = String(periodoQuery?.modelo || 'dominio').toLowerCase() === 'ci' ? 'ci' : 'dominio';
  const tipoNorm = String(tipo || '').toLowerCase();
  let dados;
  let buffer;
  let periodo;

  try {
    periodo = parsePeriodoRelatorio(periodoQuery);
  } catch {
    periodo = null;
  }

  const ctxBase = () => ({
    modelo,
    livro: '0001',
    agora: new Date(),
    empresa: dados.empresa,
    periodo: dados.periodo,
    contador: identidade.contador,
    socio: identidade.socio,
    escritorio: identidade.escritorio,
    logoPath: identidade.logoPath,
    tema: identidade.tema,
    titulo: '',
  });

  if (tipoNorm === 'balancete') {
    dados = await relatorioDominio.balanceteHierarquico(userId, empresaId, periodoQuery);
    if (!dados) return null;
    const ctx = { ...ctxBase(), titulo: 'BALANCETE' };
    buffer = await gerarBalancetePdf(dados, ctx);
  } else if (tipoNorm === 'dre') {
    dados = await relatorioDominio.dreHierarquica(userId, empresaId, periodoQuery);
    if (!dados) return null;
    buffer = await gerarDrePdf(dados, ctxBase());
  } else if (tipoNorm === 'balanco') {
    dados = await relatorioDominio.balancoPatrimonial(userId, empresaId, periodoQuery);
    if (!dados) return null;
    buffer = await gerarBalancoPdf(dados, ctxBase());
  } else if (tipoNorm === 'razao') {
    dados = await relatorioDominio.razaoGeral(userId, empresaId, periodoQuery, {
      contaCodigo: periodoQuery.conta,
    });
    if (!dados) return null;
    buffer = await gerarRazaoPdf(dados, ctxBase());
  } else {
    throw new Error('Tipo de relatório inválido. Use: balancete, dre, balanco ou razao.');
  }

  const nome = nomeArquivoContabil(
    tipoNorm,
    { razao_social: dados.empresa?.razaoSocial },
    periodo || dados.periodo,
  );

  return { buffer, nome, dados };
}

function escHtml(value) {
  return documentoPdfService.esc(value);
}

function classeNivel(linha) {
  const nivel = Math.max(1, Math.min(Number(linha?.nivel) || 1, 6));
  return `nivel-${nivel}${linha?.analitica ? ' analitica' : ' sintetica'}`;
}

function valorNeutro(value) {
  return `<span class="valor neutro">${formatMoeda(value)}</span>`;
}

function naturezaEsperada(tipo) {
  return ['A', 'D', 'DR'].includes(String(tipo || '').trim()) ? 'D' : 'C';
}

function saldoHtml(valor, saldoFmt, tipo) {
  const numero = Number(valor || 0);
  if (Math.abs(numero) < 0.005) return '<span class="saldo neutro">0,00 —</span>';
  const texto = String(saldoFmt || '').trim();
  const natureza = /([DC])$/.exec(texto)?.[1] || naturezaEsperada(tipo);
  const invertido = natureza !== naturezaEsperada(tipo);
  const exibicao = texto || `${formatMoeda(Math.abs(numero))} ${natureza}`;
  return `<span class="saldo ${invertido ? 'invertido' : 'regular'}">${escHtml(exibicao)}${
    invertido ? '<small>saldo invertido</small>' : ''
  }</span>`;
}

function dreValorHtml(valor) {
  if (valor == null) return '';
  const numero = Number(valor || 0);
  if (Math.abs(numero) < 0.005) return '<span class="dre-valor zero">0,00</span>';
  const positivo = numero > 0;
  return `<span class="dre-valor ${positivo ? 'positivo' : 'negativo'}">${
    positivo ? '+' : '−'
  } ${formatMoeda(Math.abs(numero))}</span>`;
}

function observacaoHtml(linha) {
  return linha?.observacao
    ? `<div class="observacao">Obs.: ${escHtml(linha.observacao)}</div>`
    : '';
}

function celulaDescricao(linha) {
  return `<td class="descricao ${classeNivel(linha)}"><span>${escHtml(linha.descricao || '—')}</span>${observacaoHtml(linha)}</td>`;
}

function tabelaBalancete(dados, modelo) {
  const dominio = ehDominio(modelo);
  const headers = dominio
    ? ['Cód.', 'Descrição da conta', 'Classificação', 'Saldo atual', 'Saldo anterior', 'Débito', 'Crédito']
    : ['Código', 'Descrição da conta', 'Saldo anterior', 'Débito', 'Crédito', 'Saldo atual'];
  const rows = (dados.linhas || []).map((linha) => {
    const cells = dominio
      ? [
        `<td>${escHtml(linha.codigoReduzido || '')}</td>`,
        celulaDescricao(linha),
        `<td>${escHtml(linha.classificacao || linha.codigo || '')}</td>`,
        `<td class="num">${saldoHtml(linha.saldoAtual, linha.saldoAtualFmt, linha.tipo)}</td>`,
        `<td class="num">${saldoHtml(linha.saldoAnterior, linha.saldoAnteriorFmt, linha.tipo)}</td>`,
        `<td class="num">${valorNeutro(linha.debito)}</td>`,
        `<td class="num">${valorNeutro(linha.credito)}</td>`,
      ]
      : [
        `<td>${escHtml(linha.codigo || '')}</td>`,
        celulaDescricao(linha),
        `<td class="num">${saldoHtml(linha.saldoAnterior, linha.saldoAnteriorFmt, linha.tipo)}</td>`,
        `<td class="num">${valorNeutro(linha.debito)}</td>`,
        `<td class="num">${valorNeutro(linha.credito)}</td>`,
        `<td class="num">${saldoHtml(linha.saldoAtual, linha.saldoAtualFmt, linha.tipo)}</td>`,
      ];
    const colunas = dominio ? 7 : 6;
    return `<tr class="${classeNivel(linha)}">${cells.join('')}</tr>${linhasEntidades(linha, colunas, dados.formato)}`;
  }).join('');

  let resumo = '';
  if (dominio && dados.resumo) {
    const linhas = [
      ...(dados.resumo.grupos || []),
      { descricao: 'CONTAS DEVEDORAS', ...dados.resumo.contasDevedoras },
      { descricao: 'CONTAS CREDORAS', ...dados.resumo.contasCredoras },
    ];
    resumo = `<section class="resumo"><h2>Resumo do balancete</h2>
      <table><thead><tr><th>Grupo</th><th class="num">Saldo atual</th><th class="num">Débito</th><th class="num">Crédito</th><th class="num">Saldo anterior</th></tr></thead>
      <tbody>${linhas.map((linha) => `<tr><td>${escHtml(linha.descricao)}</td>
        <td class="num">${escHtml(linha.saldoAtualFmt || '0,00')}</td>
        <td class="num">${formatMoeda(linha.debito)}</td><td class="num">${formatMoeda(linha.credito)}</td>
        <td class="num">${escHtml(linha.saldoAnteriorFmt || '0,00')}</td></tr>`).join('')}</tbody></table>
      <div class="resumo-resultados"><b>Resultado do período</b>${dreValorHtml(dados.resumo.resultadoMes)}</div></section>`;
  }
  const primeiraNumerica = dominio ? 3 : 2;
  const colunas = dominio
    ? ['8%', '27%', '17%', '12%', '12%', '12%', '12%']
    : ['10%', '34%', '14%', '14%', '14%', '14%'];
  return `<table class="relatorio-table balancete"><colgroup>${colunas.map((w) => `<col style="width:${w}">`).join('')}</colgroup><thead><tr>${headers.map((h, i) => `<th${i >= primeiraNumerica ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows || '<tr><td colspan="7" class="vazio">Sem movimentos no período.</td></tr>'}</tbody></table>${resumo}`;
}

function tabelaDre(dados) {
  const rows = (dados.linhas || []).map((linha, index) => {
    const classes = [
      linha.tipo || 'conta',
      `nivel-${Math.max(0, Number(linha.nivel) || 0)}`,
      linha.destaque ? 'destaque' : '',
      linha.tipo === 'conta' && index % 2 ? 'zebra' : '',
    ].filter(Boolean).join(' ');
    return `<tr class="${classes}"><td class="descricao"><span>${escHtml(linha.descricao || '—')}</span>${
      observacaoHtml(linha)
    }</td><td class="num">${dreValorHtml(linha.valor)}</td></tr>${
      linha.tipo === 'conta' ? linhasEntidades(linha, 2, dados.formato, { exigirAnalitica: false }) : ''
    }`;
  }).join('');
  return `<table class="relatorio-table dre"><thead><tr><th>Descrição</th><th class="num">Valor</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function linhasBalanco(linhas, formato) {
  return (linhas || []).map((linha) => `<tr class="${classeNivel(linha)}">
    <td>${escHtml(linha.codigo || '')}</td>${celulaDescricao(linha)}
    <td class="num">${saldoHtml(linha.saldoAtual, linha.saldoAtualFmt, linha.tipo)}</td></tr>${linhasEntidades(linha, 3, formato)}`).join('');
}

function tabelaBalanco(dados, modelo) {
  const ativo = (dados.linhas || []).filter((linha) => linha.tipo === 'A');
  const passivo = (dados.linhas || []).filter((linha) => linha.tipo === 'P' || linha.tipo === 'PL');
  const diff = Number(dados.totais?.diferenca || 0);
  const alerta = Math.abs(diff) > 0.02
    ? `<div class="alerta">Diferença entre Ativo e Passivo + PL: ${formatMoeda(diff)}. Verifique a transferência do resultado.</div>`
    : '';
  if (ehDominio(modelo)) {
    return `<div class="balanco-grid">
      <section><h2>Ativo</h2><table class="relatorio-table balanco"><thead><tr><th>Código</th><th>Conta</th><th class="num">Saldo D/C</th></tr></thead>
        <tbody>${linhasBalanco(ativo, dados.formato)}</tbody><tfoot><tr><td colspan="2">TOTAL DO ATIVO</td><td class="num">${formatMoeda(dados.totais?.ativo)}</td></tr></tfoot></table></section>
      <section><h2>Passivo e Patrimônio Líquido</h2><table class="relatorio-table balanco"><thead><tr><th>Código</th><th>Conta</th><th class="num">Saldo D/C</th></tr></thead>
        <tbody>${linhasBalanco(passivo, dados.formato)}</tbody><tfoot><tr><td colspan="2">TOTAL PASSIVO + PL</td><td class="num">${formatMoeda(dados.totais?.passivoMaisPl)}</td></tr></tfoot></table></section>
    </div>${alerta}`;
  }
  return `<table class="relatorio-table balanco"><thead><tr><th>Código</th><th>Descrição</th><th class="num">Saldo D/C</th></tr></thead>
    <tbody><tr class="secao"><td colspan="3">ATIVO</td></tr>${linhasBalanco(ativo, dados.formato)}
      <tr class="secao"><td colspan="3">PASSIVO E PATRIMÔNIO LÍQUIDO</td></tr>${linhasBalanco(passivo, dados.formato)}</tbody>
    <tfoot><tr><td colspan="2">TOTAL DO ATIVO</td><td class="num">${formatMoeda(dados.totais?.ativo)}</td></tr>
      <tr><td colspan="2">TOTAL PASSIVO + PL</td><td class="num">${formatMoeda(dados.totais?.passivoMaisPl)}</td></tr></tfoot></table>${alerta}`;
}

/**
 * Faixa de procedência sob a linha do relatório (#900).
 * Mesma informação da tela de Lançamentos: de onde o fato veio. Preview e PDF
 * saem do mesmo HTML, então isto vale para os dois.
 */
function linhaProcedencia(mov, colunas, formato) {
  // Sintético não abre contraparte em nenhum relatório — a conta é o grão.
  if (formato === 'sintetico') return '';
  const p = mov?.procedencia;
  if (!p || !p.nome) return '';
  const partes = [];
  if (p.papel) partes.push(`<span class="proc-papel">${escHtml(p.papel)}</span>`);
  partes.push(`<span class="proc-nome">${escHtml(p.nome)}</span>`);
  if (p.documento) partes.push(`<span class="proc-doc">${escHtml(formatDocumento(p.documento))}</span>`);
  if (p.canal) partes.push(`<span class="proc-canal">${escHtml(p.canal)}</span>`);
  return `<tr class="proc-linha"><td colspan="${colunas}">${partes.join(' ')}</td></tr>`;
}

/** CNPJ/CPF legível; devolve o original quando não reconhece o formato. */
function formatDocumento(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  return String(valor || '');
}

/**
 * Entidades que moveram uma conta analítica, na abertura "Por entidade".
 * Some no modo Sintético — lá a conta é o menor grão exibido.
 */
function linhasEntidades(linha, colunas, formato, { exigirAnalitica = true } = {}) {
  if (formato === 'sintetico') return '';
  const entidades = linha?.entidades || [];
  if (!entidades.length) return '';
  // Balancete e Balanço só abrem conta analítica; na DRE a linha de conta já é
  // o grão final, então não existe `analitica` para conferir.
  if (exigirAnalitica && !linha.analitica) return '';
  return entidades.map((e) => `<tr class="ent-linha"><td colspan="${colunas}">
    <span class="ent-nome">${escHtml(e.nome)}</span>${e.documento ? `<span class="ent-doc">${escHtml(formatDocumento(e.documento))}</span>` : ''}
    <span class="ent-qtd">${e.qtd} mov.</span>
    <span class="ent-valor">D ${formatMoeda(e.debito)} · C ${formatMoeda(e.credito)}</span>
  </td></tr>`).join('');
}

function tabelaRazao(dados) {
  const contas = dados.contas?.length ? dados.contas : [{
    codigo: dados.contaCodigo || '',
    descricao: '',
    movimentos: dados.movimentos || [],
    debito: 0,
    credito: 0,
    saldo: 0,
    saldoFmt: '0,00',
    tipo: 'A',
  }];
  return contas.map((conta) => `<section class="razao-conta">
    <h2>${escHtml(conta.codigo || '')} — ${escHtml(conta.descricao || 'Conta')}</h2>
    <table class="relatorio-table razao"><thead><tr><th>Data</th><th>Histórico</th><th class="num">Débito</th><th class="num">Crédito</th><th class="num">Saldo D/C</th></tr></thead>
    <tbody>${Math.abs(Number(conta.saldoAnterior) || 0) > 0.005
      ? `<tr class="sintetica"><td></td><td>Saldo anterior ao período</td><td class="num">—</td><td class="num">—</td><td class="num">${saldoHtml(conta.saldoAnterior, conta.saldoAnteriorFmt, conta.tipo)}</td></tr>`
      : ''}${(conta.movimentos || []).map((mov) => `<tr><td>${formatDataPt(mov.data)}</td>
      <td class="historico">${escHtml(mov.historico || '')}</td><td class="num">${valorNeutro(mov.debito)}</td>
      <td class="num">${valorNeutro(mov.credito)}</td>
      <td class="num">${saldoHtml(mov.saldo, mov.saldoFmt, mov.tipo || conta.tipo)}</td></tr>${linhaProcedencia(mov, 5, dados.formato)}`).join('')}</tbody>
    <tfoot><tr><td></td><td>Totais da conta</td><td class="num">${formatMoeda(conta.debito)}</td>
      <td class="num">${formatMoeda(conta.credito)}</td>
      <td class="num">${saldoHtml(conta.saldo, conta.saldoFmt, conta.tipo)}</td></tr></tfoot></table></section>`).join('');
}

function cssRelatorio(ctx, landscape) {
  const tema = ctx.tema || temaContabil(null);
  return `
    :root{--accent:${tema.titulo};--bar:${tema.barra};--surface:${tema.surface};--on-surface:${tema.onSurface};
      --line:${tema.linha};--line-strong:${tema.linhaForte};--group:${tema.grupoBg};
      --subtotal:${tema.subtotalBg};--subaccount:${tema.subcontaBg};--green:#167647;--red:#b42318;--amber:#a15c00}
    *{box-sizing:border-box}html,body{margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;color:#111827;background:#e9edf2}
    body{font-size:9px}.sheet{width:${landscape ? '297mm' : '210mm'};min-height:${landscape ? '210mm' : '297mm'};
      margin:20px auto;background:#fff;padding:12mm 10mm 16mm;box-shadow:0 8px 28px rgba(15,23,42,.16)}
    .report-header{display:grid;grid-template-columns:1fr auto;gap:16px;align-items:start;border-bottom:3px solid var(--bar);padding-bottom:8px;margin-bottom:12px}
    .brand{display:flex;align-items:center;gap:10px}.brand img{max-width:42mm;max-height:15mm;object-fit:contain}
    .brand-name{font-weight:800;color:var(--accent);font-size:12px}.brand-sub{font-size:8px;color:#667085;margin-top:2px}
    .meta{text-align:right;line-height:1.45;color:#475467}.meta b{color:#111827}
    .titulo{text-align:center;margin:10px 0 12px}.titulo h1{margin:0;color:var(--accent);font-size:16px;letter-spacing:.04em}
    .titulo p{margin:4px 0 0;color:#475467}.empresa{font-weight:700;color:#111827}
    table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}
    th{background:var(--surface);color:var(--on-surface);font-size:7.5px;text-transform:uppercase;letter-spacing:.03em;text-align:left}
    th,td{padding:4px 5px;border-bottom:1px solid var(--line);vertical-align:top}
    td.num,th.num,th:last-child{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
    tr{break-inside:avoid}.descricao span{display:block}.descricao.nivel-2 span{padding-left:8px}.descricao.nivel-3 span{padding-left:16px}
    .descricao.nivel-4 span{padding-left:24px}.descricao.nivel-5 span,.descricao.nivel-6 span{padding-left:32px}
    tr.sintetica td{font-weight:700;background:var(--group)}tr.sintetica.nivel-1 td,tr.sintetica.nivel-2 td{background:var(--subtotal)}
    tr.analitica:nth-child(even) td{background:var(--subaccount)}.observacao{font-size:7px;color:#667085;margin:2px 0 0 8px;white-space:normal}
    .valor.neutro{color:#344054}.saldo{display:inline-flex;flex-direction:column;align-items:flex-end;gap:1px}
    .saldo.regular{color:#344054}.saldo.invertido{color:var(--amber);font-weight:800}.saldo small{font-size:6px;text-transform:uppercase}
    .dre th:last-child{width:30%}.dre td{padding:5px 7px}.dre tr.grupo td{font-weight:800;background:var(--group);border-top:1px solid var(--line-strong)}
    .dre tr.subtotal td,.dre tr.total td{font-weight:800;background:var(--subtotal);border-top:1px solid var(--line-strong)}
    .dre tr.destaque td{color:var(--accent)}.dre tr.nivel-1 .descricao{padding-left:16px}.dre tr.nivel-2 .descricao{padding-left:28px}
    .dre tr.zebra td{background:var(--subaccount)}.dre-valor.positivo{color:var(--green);font-weight:800}
    .dre-valor.negativo{color:var(--red);font-weight:800}.dre-valor.zero{color:#667085}
    .resumo{margin-top:14px;break-inside:avoid}.resumo h2,.razao-conta h2,.balanco-grid h2{font-size:10px;color:var(--accent);margin:0 0 5px}
    .resumo-resultados{display:grid;grid-template-columns:1fr auto;gap:5px 12px;margin-top:7px;padding:7px;background:var(--group)}
    .balanco-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.balanco-grid section{min-width:0}
    .balanco th:first-child{width:19%}.balanco th:last-child{width:27%}.secao td{font-weight:800;color:var(--accent);background:var(--subtotal)}
    tfoot td{font-weight:800;border-top:1.5px solid var(--line-strong);background:var(--group)}
    .alerta{margin-top:8px;padding:7px 9px;border:1px solid #f0b35a;background:#fff8eb;color:#854a00;font-weight:700}
    tr.proc-linha td,tr.ent-linha td{padding:2px 5px 4px 18px;font-size:7px;color:#475467;background:#fbfaf5;border-bottom:1px solid var(--line)}
    tr.proc-linha td:before,tr.ent-linha td:before{content:"↳";display:inline-block;margin-right:6px;color:var(--bar);font-weight:800}
    tr.proc-linha td{border-left:2px solid var(--amber)}
    .proc-papel,.ent-qtd{text-transform:uppercase;letter-spacing:.04em;font-size:6.5px;color:#667085;margin-right:5px}
    .proc-nome,.ent-nome{font-weight:700;color:#111827;margin-right:6px}
    .proc-doc,.ent-doc{font-variant-numeric:tabular-nums;margin-right:6px}
    .proc-canal{border:1px solid var(--line);padding:0 3px;font-size:6.5px;text-transform:uppercase;font-weight:700}
    .ent-valor{font-variant-numeric:tabular-nums;color:#344054}
    .razao-conta{margin-bottom:14px}.razao-conta h2{padding:6px 8px;background:var(--group);border-left:3px solid var(--bar)}
    .razao th:nth-child(1){width:10%}.razao th:nth-child(2){width:48%}.razao th:nth-child(n+3){width:14%}
    .historico{white-space:normal}.encerramento{break-inside:avoid}.nota-responsabilidade{margin-top:12mm;padding:8px 10px;border:1px solid var(--line-strong);
      border-left:3px solid var(--bar);background:var(--subaccount);color:#475467;font-size:7.5px;line-height:1.45;break-inside:avoid}
    .nota-responsabilidade b{color:#111827}.assinaturas{display:grid;grid-template-columns:1fr 1fr;gap:24mm;margin-top:14mm;break-inside:avoid}
    .assinatura{border-top:1px solid #344054;padding-top:5px;text-align:center;line-height:1.45}.assinatura b{display:block}
    .vazio{text-align:center;color:#667085;padding:16px}
    @page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:0}
    @media print{html,body{background:#fff}.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}.report-header{break-inside:avoid}}
    @media screen and (max-width:900px){body{background:#fff}.sheet{width:100%;min-height:0;margin:0;padding:16px;box-shadow:none}}
  `;
}

function assinaturasHtml(ctx) {
  const contador = ctx.contador || {};
  const socio = ctx.socio || {};
  return `<div class="assinaturas"><div class="assinatura"><b>${escHtml(contador.nome)}</b>
    <span>CRC ${escHtml(contador.crc)}</span><br><span>CPF ${escHtml(contador.cpf || '—')}</span></div>
    <div class="assinatura"><b>${escHtml(socio.nome || 'Representante legal')}</b>
    <span>${socio.nome ? `CPF ${escHtml(socio.cpf || '—')}` : 'Assinatura da empresa'}</span></div></div>`;
}

function notaResponsabilidadeHtml() {
  return `<aside class="nota-responsabilidade"><b>Demonstração gerencial não auditada.</b>
    Este relatório foi elaborado com base nos dados, documentos fiscais e extratos bancários disponibilizados pela empresa.
    Não foi submetido a auditoria independente. Movimentos sem documento comprobatório representam reconstruções gerenciais,
    podem exigir reclassificação e não substituem demonstrações contábeis oficiais suportadas por documentação completa.</aside>`;
}

function tituloRelatorio(tipo, dados) {
  const fim = dados.periodo?.label?.split(' - ')[1] || dados.periodo?.label || '';
  if (tipo === 'dre') return `DEMONSTRAÇÃO DO RESULTADO DO EXERCÍCIO EM ${fim}`;
  if (tipo === 'balanco') return `BALANÇO PATRIMONIAL EM ${fim}`;
  if (tipo === 'razao') return dados.contaCodigo ? `RAZÃO — ${dados.contaCodigo}` : 'RAZÃO ANALÍTICO';
  return 'BALANCETE';
}

function corpoRelatorio(tipo, dados, modelo) {
  if (tipo === 'balancete') return tabelaBalancete(dados, modelo);
  if (tipo === 'dre') return tabelaDre(dados);
  if (tipo === 'balanco') return tabelaBalanco(dados, modelo);
  return tabelaRazao(dados);
}

async function carregarDadosHtml(userId, empresaId, tipo, periodoQuery) {
  if (tipo === 'balancete') return relatorioDominio.balanceteHierarquico(userId, empresaId, periodoQuery);
  if (tipo === 'dre') return relatorioDominio.dreHierarquica(userId, empresaId, periodoQuery);
  if (tipo === 'balanco') return relatorioDominio.balancoPatrimonial(userId, empresaId, periodoQuery);
  if (tipo === 'razao') {
    return relatorioDominio.razaoGeral(userId, empresaId, periodoQuery, { contaCodigo: periodoQuery.conta });
  }
  throw new Error('Tipo de relatório inválido. Use: balancete, dre, balanco ou razao.');
}

async function gerarHtml(userId, empresaId, tipo, periodoQuery = {}) {
  const tipoNorm = String(tipo || '').toLowerCase();
  const modelo = String(periodoQuery.modelo || 'dominio').toLowerCase() === 'ci' ? 'ci' : 'dominio';
  if (['diario', 'dfc', 'dmpl', 'dlpa'].includes(tipoNorm)) {
    const formal = await relatoriosFormais.gerar(userId, empresaId, tipoNorm, {
      ano: periodoQuery.ano || periodoQuery.anoInicio,
      mes: periodoQuery.mes,
    });
    if (!formal) return null;
    return {
      html: formal.html,
      nome: `${tipoNorm}-${periodoQuery.ano || periodoQuery.anoInicio}.pdf`,
      dados: formal.dados,
      tipo: tipoNorm,
      modelo: 'formal',
      periodo: formal.dados.periodo,
      documentoCompleto: true,
      landscape: tipoNorm !== 'diario',
    };
  }
  const dados = await carregarDadosHtml(userId, empresaId, tipoNorm, periodoQuery);
  if (!dados) return null;
  const identidade = await carregarIdentidadePdf(empresaId);
  if (!identidade.contador?.nome || !identidade.contador?.crc) {
    throw Object.assign(
      new Error('Contador ausente na marca — não é possível assinar o PDF. Cadastre em Config. escritório → Dados.'),
      { status: 422, code: 'CONTADOR_AUSENTE' },
    );
  }
  const landscape = tipoNorm !== 'dre';
  const logoUri = documentoPdfService.logoDataUriFromPath(identidade.logoPath);
  const agora = new Date();
  const ctx = { ...identidade, agora, modelo, empresa: dados.empresa, periodo: dados.periodo };
  const titulo = tituloRelatorio(tipoNorm, dados);
  const marcaHtml = logoUri
    ? `<img src="${logoUri}" alt="Logo do escritório">`
    : '';
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(titulo)}</title>
    <style>${cssRelatorio(ctx, landscape)}</style></head><body><main class="sheet">
    <header class="report-header"><div class="brand">${marcaHtml}<div><div class="brand-name">${escHtml(identidade.escritorio)}</div>
      <div class="brand-sub">Relatórios contábeis</div></div></div><div class="meta">
      <div><b>Emissão:</b> ${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>
      <div><b>Modelo:</b> ${modelo === 'ci' ? 'Nexo Automação Contábil' : 'Domínio'}</div></div></header>
    <section class="titulo"><h1>${escHtml(titulo)}</h1><p><span class="empresa">${escHtml(dados.empresa?.razaoSocial || '—')}</span>
      · CNPJ ${escHtml(formatCnpj(dados.empresa?.cnpj))} · Período ${escHtml(dados.periodo?.label || '—')}</p></section>
    ${corpoRelatorio(tipoNorm, dados, modelo)}<section class="encerramento">${notaResponsabilidadeHtml()}${assinaturasHtml(ctx)}</section>
    </main></body></html>`;
  const periodo = parsePeriodoRelatorio(periodoQuery);
  const nome = nomeArquivoContabil(tipoNorm, { razao_social: dados.empresa?.razaoSocial }, periodo || dados.periodo);
  return {
    html,
    nome,
    dados,
    tipo: tipoNorm,
    modelo,
    periodo: dados.periodo,
    documentoCompleto: true,
    landscape,
  };
}

async function gerarPdfHtml(userId, empresaId, tipo, periodoQuery = {}) {
  const documento = await gerarHtml(userId, empresaId, tipo, periodoQuery);
  if (!documento) return null;
  const buffer = await documentoPdfService.htmlToPdf(documento.html, {
    landscape: documento.landscape,
    displayHeaderFooter: false,
    footerTemplate: '<div></div>',
    margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
  });
  return { ...documento, buffer };
}

module.exports = {
  gerarPdf: gerarPdfHtml,
  gerarHtml,
};
