/**
 * Simulação de impostos LP — PDF com a marca do escritório no CPS.
 * Mesma lógica de branding do relatório de faturamento.
 */
const PDFDocument = require('pdfkit');
const empresasService = require('../../services/empresas.service');
const apuracaoLpService = require('./apuracao-lp.service');
const {
  buildTemaFaturamento,
  resolverCpsVariantEmpresa,
} = require('../financeiro/faturamento-relatorio.service');
const { nomeArquivoSimulacao } = require('../../utils/nomeArquivoFiscal');

const MARGIN_TOP = 40;
const MARGIN_BOTTOM = 36;
const MARGIN_X = 48;
const FOOTER_H = 0;
const SIGNATURE_H = 76;

const MESES_NOME = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

let temaPdf = null; // por request (branding do tenant) — identidade não pode ser lida no boot

function formatCnpj(cnpj) {
  const d = String(cnpj || '').replace(/\D/g, '');
  if (d.length !== 14) return cnpj || '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatMoeda(v) {
  const n = Number(v) || 0;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function pctLabel(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return `${(n * 100).toFixed(2).replace('.', ',')}%`;
}

function montarEndereco(empresa) {
  const parts = [
    [empresa.tipo_logradouro, empresa.logradouro, empresa.numero].filter(Boolean).join(' '),
    empresa.bairro,
    [empresa.municipio, empresa.uf].filter(Boolean).join('/'),
    empresa.cep ? `CEP ${empresa.cep}` : null,
  ].filter(Boolean);
  return parts.join(' — ') || '—';
}

function fontSizeParaCaber(doc, texto, largura, max = 10, min = 6.5) {
  let size = max;
  while (size >= min) {
    doc.font('Helvetica-Bold').fontSize(size);
    if (doc.widthOfString(String(texto)) <= largura) return size;
    size -= 0.25;
  }
  return min;
}

function createLayout(doc) {
  const { drawBrandHeaderPdfKit } = require('../cps/pdfkit-brand-header');
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const innerW = pageW - MARGIN_X * 2;
  const contentBottom = pageH - MARGIN_BOTTOM - FOOTER_H;
  let y = MARGIN_TOP;

  function drawHeader() {
    y = drawBrandHeaderPdfKit(doc, temaPdf, pageW);
  }

  function newPage() {
    doc.addPage();
    drawHeader();
  }

  function ensureSpace(need) {
    if (y + need > contentBottom) newPage();
  }

  drawHeader();
  return {
    doc,
    innerW,
    marginL: MARGIN_X,
    contentBottom,
    get y() { return y; },
    set y(v) { y = v; },
    advance(dy) { y += dy; },
    ensureSpace,
    newPage,
  };
}

function drawKpiCard(doc, x, y, w, h, label, value, accent = false) {
  const padX = 8;
  const inner = w - padX * 2;
  doc.save();
  doc.roundedRect(x, y, w, h, 6).fillAndStroke(temaPdf.corCardBg, temaPdf.corCardBorder);
  doc.fillColor('#6b7280').font('Helvetica').fontSize(6.5);
  doc.text(label.toUpperCase(), x + padX, y + 8, { width: inner, lineBreak: false });
  const valSize = fontSizeParaCaber(doc, value, inner, w >= 120 ? 11 : 9, 6.5);
  doc.fillColor(accent ? temaPdf.corHighlight : '#111827').font('Helvetica-Bold').fontSize(valSize);
  doc.text(String(value), x + padX, y + 24, { width: inner, lineBreak: false });
  doc.restore();
}

function drawAssinaturaContador(layout) {
  const { doc, marginL, innerW } = layout;
  const cfg = temaPdf?.contador;
  if (!cfg?.nome || !cfg?.crc) {
    throw Object.assign(
      new Error('Contador ausente na marca — não é possível assinar o PDF. Cadastre em Config. escritório → Dados.'),
      { status: 422, code: 'CONTADOR_AUSENTE' },
    );
  }
  const blockW = Math.min(280, innerW);
  const x = marginL + (innerW - blockW) / 2;
  let cy = layout.y;

  doc.save();
  doc.roundedRect(x - 8, cy - 6, blockW + 16, SIGNATURE_H - 8, 6)
    .fillAndStroke('#fafbfc', temaPdf.corCardBorder);
  doc.restore();

  doc.fillColor('#6b7280').font('Helvetica').fontSize(7);
  doc.text('Contador(a) responsável', x, cy, { width: blockW, align: 'center' });
  cy += 12;
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
  doc.text(cfg.nome, x, cy, { width: blockW, align: 'center' });
  cy += 14;
  doc.font('Helvetica').fontSize(8).fillColor('#374151');
  doc.text(`CPF ${cfg.cpf}  ·  CRC ${cfg.crc}`, x, cy, { width: blockW, align: 'center' });
  cy += 20;
  doc.strokeColor('#94a3b8').lineWidth(0.8);
  doc.moveTo(x + 20, cy).lineTo(x + blockW - 20, cy).stroke();
  cy += 8;
  doc.fillColor('#6b7280').font('Helvetica').fontSize(7);
  doc.text('Assinatura digital (certificado ICP-Brasil)', x, cy, { width: blockW, align: 'center' });

  layout.y = cy + 14;
}

function labelStatusImposto(tipo, imp) {
  if (tipo === 'iss') {
    if (imp?.isento) return 'Isento';
    if (imp?.devidoNoMes) return 'Devido (prefeitura)';
    return '—';
  }
  if (tipo === 'irpj' || tipo === 'csll') {
    return imp?.devidoNoMes ? 'Devido agora' : 'No fechamento do trim.';
  }
  return imp?.devidoNoMes ? 'Devido' : '—';
}

function linhaAliquota(tipo, imp) {
  if (tipo === 'pis' || tipo === 'cofins') return pctLabel(imp.aliquota);
  if (tipo === 'irpj') {
    let s = '15%';
    if (imp.adicional > 0) s += ` + adic. ${formatMoeda(imp.adicional)}`;
    return s;
  }
  if (tipo === 'csll') return '9% sobre presunção';
  if (tipo === 'iss') return pctLabel(imp?.aliquota ?? 0.02);
  return '—';
}

function linhaValor(tipo, imp) {
  if (tipo === 'irpj') return formatMoeda(imp.valorTotal);
  if (tipo === 'iss') return formatMoeda(imp?.valor ?? 0);
  return formatMoeda(imp?.valor ?? 0);
}

function renderTabelaImpostos(layout, apuracao) {
  const { doc, marginL, innerW } = layout;
  const imp = apuracao.impostos;
  if (!imp) return;

  layout.ensureSpace(160);
  doc.fillColor(temaPdf.corAccent).font('Helvetica-Bold').fontSize(10);
  doc.text('Impostos apurados', marginL, layout.y);
  layout.advance(14);

  const colW = [72, 78, 130, 88, innerW - 72 - 78 - 130 - 88];
  const rowH = 22;
  const headers = ['Imposto', 'Periodicidade', 'Alíquota / base', 'Valor', 'Status'];

  doc.save();
  doc.rect(marginL, layout.y, innerW, rowH).fill(temaPdf.corTableBand);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7);
  let cx = marginL + 6;
  headers.forEach((h, i) => {
    doc.text(h, cx, layout.y + 7, { width: colW[i] - 10, lineBreak: false });
    cx += colW[i];
  });
  doc.restore();
  layout.advance(rowH);

  const linhas = [
    ['PIS', 'Mensal', 'pis'],
    ['COFINS', 'Mensal', 'cofins'],
    ['IRPJ', 'Trimestral', 'irpj'],
    ['CSLL', 'Trimestral', 'csll'],
    ['ISS', 'Mensal', 'iss'],
  ];

  linhas.forEach(([nome, periodicidade, key], idx) => {
    const item = imp[key];
    const cells = [
      nome,
      periodicidade,
      linhaAliquota(key, item),
      linhaValor(key, item),
      labelStatusImposto(key, item),
    ];
    if (idx % 2 === 1) {
      doc.save();
      doc.rect(marginL, layout.y, innerW, rowH).fill('#f8fafc');
      doc.restore();
    }
    doc.fillColor('#111827').font('Helvetica').fontSize(7.5);
    cx = marginL + 6;
    cells.forEach((cell, i) => {
      const align = i === 3 ? 'right' : 'left';
      doc.text(String(cell), cx, layout.y + 7, { width: colW[i] - 10, align, lineBreak: false });
      cx += colW[i];
    });
    layout.advance(rowH);
  });

  layout.advance(8);
}

async function generatePdfBuffer(dados) {
  temaPdf = dados.branding || (await buildTemaFaturamento(undefined, dados.tenantSlug));
  const ap = dados.apuracao;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: MARGIN_TOP, bottom: MARGIN_BOTTOM, left: MARGIN_X, right: MARGIN_X },
      info: {
        Title: `Simulação de impostos — ${dados.empresa.razaoSocial}`,
        Author: temaPdf.author,
      },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const layout = createLayout(doc);
    const { marginL, innerW } = layout;

    doc.fillColor(temaPdf.corAccent).font('Helvetica-Bold').fontSize(15);
    doc.text('SIMULAÇÃO DE IMPOSTOS — LUCRO PRESUMIDO', marginL, layout.y, { width: innerW, align: 'center' });
    layout.advance(18);

    const semMovimento = Number(ap.receita?.mes) === 0 && Number(ap.receita?.qtdNotasMes || 0) === 0;
    const movimentoLabel = semMovimento ? 'SEM MOVIMENTO' : 'COM MOVIMENTO';

    doc.fillColor('#6b7280').font('Helvetica').fontSize(7.5);
    doc.text(
      `Emitido em ${new Date(dados.emitidoEm).toLocaleDateString('pt-BR')} · ${ap.mesNome}/${ap.ano} · ${movimentoLabel}`,
      marginL,
      layout.y,
      { width: innerW, align: 'center' },
    );
    layout.advance(14);

    const companyH = 60;
    doc.save();
    doc.roundedRect(marginL, layout.y, innerW, companyH, 6).fillAndStroke('#f8fafc', temaPdf.corCardBorder);
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10);
    doc.text(dados.empresa.razaoSocial, marginL + 12, layout.y + 10, { width: innerW - 24 });
    doc.font('Helvetica').fontSize(8).fillColor('#374151');
    doc.text(`CNPJ: ${dados.empresa.cnpjFmt}`, marginL + 12, layout.y + 24);
    doc.text(dados.empresa.endereco, marginL + 12, layout.y + 36, { width: innerW - 24 });
    doc.text(
      `Competência: ${ap.mesNome}/${ap.ano} · Lucro Presumido · Presunção ${pctLabel(ap.presuncao?.pctIrpj)} serviços`,
      marginL + 12,
      layout.y + 48,
    );
    doc.restore();
    layout.advance(companyH + 10);

    const kpiList = [
      ['Receita do mês', formatMoeda(ap.receita?.mes), true],
      ['Receita trimestre', formatMoeda(ap.receita?.trimestre?.total), false],
      ['Total devido no mês', formatMoeda(ap.totalDevidoMes), false],
      ['ISS municipal', formatMoeda(ap.impostos?.iss?.valor ?? 0), false],
    ];
    const kpiH = 46;
    const kpiGap = 8;
    const kpiW = (innerW - kpiGap * 3) / 4;
    kpiList.forEach((k, i) => {
      drawKpiCard(doc, marginL + i * (kpiW + kpiGap), layout.y, kpiW, kpiH, k[0], k[1], k[2]);
    });
    layout.advance(kpiH + 12);

    if (ap.receita?.trimestre?.meses?.length) {
      const trimTxt = ap.receita.trimestre.meses
        .map((m) => `${MESES_NOME[m.mes - 1]?.slice(0, 3) || m.mes}: ${formatMoeda(m.receita)}`)
        .join('  ·  ');
      doc.fillColor('#6b7280').font('Helvetica').fontSize(7.5);
      doc.text(`Receitas do ${ap.trimestre}º trimestre: ${trimTxt}`, marginL, layout.y, { width: innerW });
      layout.advance(14);
    }

    renderTabelaImpostos(layout, ap);

    layout.ensureSpace(40);
    doc.fillColor('#6b7280').font('Helvetica-Oblique').fontSize(7);
    doc.text(
      'Documento informativo gerado pelo sistema. Não substitui guias, DARF, DCTFWeb ou declarações oficiais.',
      marginL,
      layout.y,
      { width: innerW, align: 'center' },
    );
    layout.advance(20);

    layout.ensureSpace(SIGNATURE_H + 10);
    drawAssinaturaContador(layout);

    doc.end();
  });
}

async function montarDados(userId, empresaId, ano, mes, tenantSlug = null) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  if (!ano || !mes || mes === 'todos') {
    const err = new Error('Informe ano e mês (1–12) para exportar a simulação.');
    err.status = 400;
    throw err;
  }

  let apuracao = await apuracaoLpService.buscarSalva(userId, empresaId, ano, mes);
  if (!apuracao) {
    apuracao = await apuracaoLpService.apurar(userId, empresaId, ano, mes);
  }
  if (!apuracao) return null;

  const branding = await buildTemaFaturamento(resolverCpsVariantEmpresa(empresa), tenantSlug);

  return {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpjFmt: formatCnpj(empresa.cnpj),
      endereco: montarEndereco(empresa),
    },
    apuracao,
    branding,
    tenantSlug,
    emitidoEm: new Date().toISOString(),
  };
}

async function gerarRelatorioPdf(userId, empresaId, ano, mes, tenantSlug = null) {
  const dados = await montarDados(userId, empresaId, ano, mes, tenantSlug);
  if (!dados) return null;
  const buffer = await generatePdfBuffer(dados);
  return {
    dados,
    buffer,
    nomeArquivo: nomeArquivoSimulacao(
      { razao_social: dados.empresa.razaoSocial },
      dados.apuracao.ano,
      dados.apuracao.mes,
    ),
  };
}

module.exports = {
  montarDados,
  gerarRelatorioPdf,
};
