/**
 * Comprovante legível do S-1299 gerado pelo Nexo Automação Contábil.
 *
 * O PDF não se apresenta como documento emitido pelo eSocial. Todos os dados
 * probatórios vêm do XML bruto devolvido pelo webservice oficial, que continua
 * disponível para download e tem seu SHA-256 impresso no comprovante.
 */
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { getPdfTheme } = require('../cps/escritorio-documento-pdf.service');
const { drawBrandHeaderPdfKit } = require('../cps/pdfkit-brand-header');

const PAGE_MARGIN = 48;
const TEXT = '#1f2937';
const MUTED = '#667085';
const LINE = '#d9dee7';
const SOFT = '#f6f8fb';
const SUCCESS = '#18794e';
const WARNING = '#9a6700';

function formatCnpj(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length !== 14) return value || '-';
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

function formatCompetencia(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})$/);
  return match ? `${match[2]}/${match[1]}` : value || '-';
}

function formatDateTime(value) {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date).replace(',', ' -');
}

function normalizarJson(value, fallback = []) {
  if (Array.isArray(value)) return value;
  if (!value) return fallback;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function resultadoEvento(evento) {
  const retornos = normalizarJson(evento?.eventos_retorno);
  const retorno = retornos.find((item) => item?.nrRecibo === evento?.nr_recibo) || retornos[0] || {};
  const codigo = Number(evento?.cd_resposta_evento ?? retorno.cdResposta ?? 201);
  const descricao = evento?.desc_resposta_evento
    || retorno.descResposta
    || (codigo === 202 ? 'Sucesso com advertência.' : 'Sucesso.');
  const ocorrencias = normalizarJson(evento?.ocorrencias).map((item) => ({
    codigo: item?.codigo ?? '-',
    mensagem: item?.descricao || item?.mensagem || 'Ocorrência informada pelo eSocial.',
    localizacao: item?.localizacao || null,
  }));
  return { codigo, descricao, ocorrencias };
}

function drawField(doc, label, value, x, y, width) {
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(label.toUpperCase(), x, y, { width });
  doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(9).text(String(value || '-'), x, y + 12, {
    width,
    ellipsis: true,
  });
}

function drawResultTable(doc, x, y, width, resultado) {
  const codeW = 72;
  const rows = resultado.ocorrencias.length
    ? resultado.ocorrencias
    : [{ codigo: resultado.codigo, mensagem: resultado.descricao, localizacao: null }];
  const headerH = 24;
  const rowHeights = rows.map((row) => {
    const texto = row.localizacao ? `${row.mensagem}\nLocalização: ${row.localizacao}` : row.mensagem;
    return Math.max(34, doc.font('Helvetica').fontSize(8).heightOfString(texto, {
      width: width - codeW - 24,
      align: 'left',
    }) + 16);
  });

  doc.save();
  doc.rect(x, y, width, headerH).fill('#e9edf3');
  doc.rect(x, y, width, headerH + rowHeights.reduce((sum, h) => sum + h, 0))
    .lineWidth(0.6).stroke(LINE);
  doc.moveTo(x + codeW, y).lineTo(x + codeW, y + headerH + rowHeights.reduce((sum, h) => sum + h, 0)).stroke(LINE);
  doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(8);
  doc.text('Código', x + 8, y + 8, { width: codeW - 16, align: 'center' });
  doc.text('Mensagem', x + codeW + 8, y + 8, { width: width - codeW - 16 });
  let rowY = y + headerH;
  rows.forEach((row, index) => {
    const rowH = rowHeights[index];
    if (index % 2 === 1) doc.rect(x, rowY, width, rowH).fill(SOFT);
    doc.moveTo(x, rowY).lineTo(x + width, rowY).stroke(LINE);
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(8);
    doc.text(String(row.codigo ?? '-'), x + 8, rowY + 10, { width: codeW - 16, align: 'center' });
    const texto = row.localizacao ? `${row.mensagem}\nLocalização: ${row.localizacao}` : row.mensagem;
    doc.font('Helvetica').fontSize(8).text(texto, x + codeW + 8, rowY + 8, {
      width: width - codeW - 16,
      align: 'left',
    });
    rowY += rowH;
  });
  doc.restore();
  return rowY;
}

async function gerarComprovantePdf(dados, options = {}) {
  const tema = options.tema || await getPdfTheme(options.tenantSlug);
  const empresa = dados.empresa || {};
  const evento = dados.evento || {};
  const xml = String(dados.xml || '');
  const resultado = resultadoEvento(evento);
  const hash = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  const emitidoEm = options.emitidoEm || new Date();

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: {
      Title: 'Comprovante de fechamento da folha sem movimento',
      Author: 'Nexo Automação Contábil',
      Subject: `eSocial S-1299 - ${dados.competencia}`,
      Creator: 'Nexo Automação Contábil',
    } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const pageW = doc.page.width;
    const contentW = pageW - PAGE_MARGIN * 2;
    const accent = tema.titleSafe || tema.title || tema.gold || '#9b7a16';
    let y = drawBrandHeaderPdfKit(doc, {
      ...tema,
      corBarra: tema.navy,
      corGold: tema.gold,
      marca: tema.marca,
      subtitulo: tema.subtitulo,
      logoPath: tema.logo_path || tema.logoPath,
    }, pageW) + 10;

    const simulado = dados.evento?.modo_operacao === 'sandbox';
    doc.fillColor(simulado ? '#b42318' : accent).font('Helvetica-Bold').fontSize(7)
      .text(simulado ? 'DOCUMENTO SIMULADO · SEM VALIDADE · NADA FOI ENVIADO AO ESOCIAL' : 'COMPROVANTE DE TRANSMISSÃO', PAGE_MARGIN, y, { characterSpacing: 1.1 });
    y += 16;
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(20)
      .text('Fechamento da folha sem movimento', PAGE_MARGIN, y, { width: contentW });
    y += 34;

    doc.roundedRect(PAGE_MARGIN, y, contentW, 47, 6).fillAndStroke(SOFT, LINE);
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(8)
      .text('Documento gerado pelo Nexo Automação Contábil', PAGE_MARGIN + 12, y + 10, { width: contentW - 24 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
      .text(simulado
        ? 'Ambiente Simulado da plataforma: protocolo e recibo são fictícios. Para transmitir de verdade, mude o Ambiente para Produção em Configuração do escritório.'
        : 'Dados transcritos do retorno oficial do eSocial. O XML original permanece disponível e é a evidência técnica de origem.', PAGE_MARGIN + 12, y + 24, { width: contentW - 24 });
    y += 63;

    doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('Identificação', PAGE_MARGIN, y);
    y += 16;
    drawField(doc, 'CNPJ', formatCnpj(empresa.cnpj), PAGE_MARGIN, y, 150);
    drawField(doc, 'Razão social / empregador', empresa.razaoSocial || empresa.razao_social || empresa.nomeFantasia, PAGE_MARGIN + 165, y, contentW - 165);
    y += 42;
    drawField(doc, 'Período de apuração', formatCompetencia(dados.competencia), PAGE_MARGIN, y, 150);
    drawField(doc, 'Evento', 'S-1299 - Fechamento dos Eventos Periódicos', PAGE_MARGIN + 165, y, contentW - 165);
    y += 48;

    doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('Protocolo e recibo', PAGE_MARGIN, y);
    y += 16;
    doc.roundedRect(PAGE_MARGIN, y, contentW, 74, 6).fillAndStroke('#ffffff', LINE);
    drawField(doc, 'Número do protocolo', evento.protocolo_envio, PAGE_MARGIN + 12, y + 12, contentW / 2 - 18);
    drawField(doc, 'Número do recibo', evento.nr_recibo, PAGE_MARGIN + contentW / 2 + 6, y + 12, contentW / 2 - 18);
    drawField(doc, 'Data/hora do envio', formatDateTime(evento.enviado_em), PAGE_MARGIN + 12, y + 44, contentW / 2 - 18);
    drawField(doc, 'Emissão deste comprovante', formatDateTime(emitidoEm), PAGE_MARGIN + contentW / 2 + 6, y + 44, contentW / 2 - 18);
    y += 91;

    const comAdvertencia = Number(resultado.codigo) === 202 || resultado.ocorrencias.length > 0;
    doc.roundedRect(PAGE_MARGIN, y, contentW, 34, 6)
      .fillAndStroke(comAdvertencia ? '#fff8e6' : '#eaf7f0', comAdvertencia ? '#ead49a' : '#a9d8bf');
    doc.fillColor(comAdvertencia ? WARNING : SUCCESS).font('Helvetica-Bold').fontSize(10)
      .text(
        `Resultado do processamento: ${resultado.codigo} - ${resultado.descricao}`,
        PAGE_MARGIN + 12,
        y + 11,
        { width: contentW - 24, align: 'center' },
      );
    y += 48;
    y = drawResultTable(doc, PAGE_MARGIN, y, contentW, resultado) + 18;

    const proofH = 78;
    if (y + proofH > doc.page.height - 66) {
      doc.addPage();
      y = PAGE_MARGIN;
    }
    doc.fillColor(accent).font('Helvetica-Bold').fontSize(9).text('Integridade da origem', PAGE_MARGIN, y);
    y += 16;
    doc.roundedRect(PAGE_MARGIN, y, contentW, proofH - 16, 6).fillAndStroke(SOFT, LINE);
    doc.fillColor(MUTED).font('Helvetica').fontSize(7)
      .text('SHA-256 DO XML OFICIAL', PAGE_MARGIN + 12, y + 10);
    doc.fillColor(TEXT).font('Courier').fontSize(7.2)
      .text(hash, PAGE_MARGIN + 12, y + 24, { width: contentW - 24 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7)
      .text(simulado ? 'Ambiente Simulado: o XML acima é fictício e não veio do eSocial.' : 'Este comprovante facilita a leitura e não substitui o arquivo XML original retornado pelo webservice do eSocial.', PAGE_MARGIN + 12, y + 44, { width: contentW - 24 });

    doc.fillColor(MUTED).font('Helvetica').fontSize(6.5)
      .text(simulado ? 'Nexo Automação Contábil - documento simulado, sem validade' : 'Nexo Automação Contábil - comprovante baseado no retorno oficial do eSocial', PAGE_MARGIN, doc.page.height - 34, { width: contentW, align: 'center' });
    doc.end();
  });
}

module.exports = {
  formatCnpj,
  formatCompetencia,
  formatDateTime,
  resultadoEvento,
  gerarComprovantePdf,
};
