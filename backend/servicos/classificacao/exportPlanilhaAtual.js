/**
 * Export "Planilha atual" — espelho do de-para na tela
 * (NCM veio → NCM + fiscais), agrupado pelo NCM que VEIO (estável).
 */
const ExcelJS = require('exceljs');
const { descricaoCadeiaTec } = require('./ncmSugestao');

const HEADER_BG = 'FF1F2937';
const HEADER_FG = 'FFFFFFFF';
const TEXT = 'FF111827';
const BORDER = 'FFD1D5DB';
const WHITE = 'FFFFFFFF';
const ZEBRA = 'FFF3F4F6';
const GROUP_BG = 'FFE8EEF7';
const GROUP_FG = 'FF0B1220';
const VEIO_BG = 'FFF8FAFC';
const DEPOIS_BG = 'FFF5F0E6';
const ALERT_BG = 'FFFEF3C7';
const ALERT_FG = 'FF92400E';

function thinBorder() {
  const s = { style: 'thin', color: { argb: BORDER } };
  return { top: s, left: s, bottom: s, right: s };
}

function fmtNcm(raw) {
  const d = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (d.length !== 8 || d === '00000000') return '';
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`;
}

/** Chave de bloco = NCM veio (ncm_bruto); vazio → sem-ncm. */
function chaveVeio(r) {
  const d = String(r.ncm_bruto || '').replace(/\D/g, '').slice(0, 8);
  if (d.length === 8 && d !== '00000000') return d;
  return 'sem-ncm';
}

function ncmVeioFmt(r) {
  return fmtNcm(r.ncm_bruto) || '';
}

const COLUMNS = [
  { key: '_seq', header: '#', width: 6 },
  { key: 'produto', header: 'Produto', width: 34 },
  { key: 'codigo', header: 'Código', width: 10 },
  { key: 'ncmVeio', header: 'NCM veio', width: 12 },
  { key: '_seta', header: '→', width: 4 },
  { key: 'ncm', header: 'NCM', width: 12 },
  { key: 'descricaoNcm', header: 'Descrição NCM', width: 48 },
  { key: 'cstIcms', header: 'CST ICMS', width: 10 },
  { key: 'cstPis', header: 'CST PIS', width: 10 },
  { key: 'cstCofins', header: 'CST COFINS', width: 11 },
  { key: 'cfop', header: 'CFOP', width: 9 },
  { key: 'cest', header: 'CEST', width: 11 },
  { key: 'cBenef', header: 'cBenef', width: 12 },
  { key: 'cstReforma', header: 'CST Reforma', width: 12 },
  { key: 'cClassTrib', header: 'cClassTrib', width: 12 },
  { key: 'ibs', header: 'IBS', width: 9 },
  { key: 'cbs', header: 'CBS', width: 9 },
  { key: 'alerta', header: 'Alerta', width: 40 },
];

function mapItem(r, seq) {
  const ncmDigits = String(r.ncm || '').replace(/\D/g, '').slice(0, 8);
  const cadeia = descricaoCadeiaTec(ncmDigits);
  return {
    _seq: seq,
    produto: r.descricao || '',
    codigo: r.codigo_item || '',
    ncmVeio: ncmVeioFmt(r),
    _seta: '→',
    ncm: r.ncm_fmt || fmtNcm(r.ncm) || '',
    descricaoNcm: (cadeia || String(r.descricao_oficial || ''))
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
    cstIcms: r.cst_icms || '',
    cstPis: r.cst_pis || '',
    cstCofins: r.cst_cofins || '',
    cfop: r.cfop || '',
    cest: r.cest || '',
    cBenef: r.c_benef || '',
    cstReforma: r.cst_reforma || '',
    cClassTrib: r.c_class_trib || '',
    ibs: r.ibs || '',
    cbs: r.cbs || '',
    alerta: r.alerta || '',
  };
}

async function buildExportPlanilhaAtual({ rows }) {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet('Planilha atual', {
    views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }],
  });

  const header = ws.getRow(1);
  header.height = 24;
  COLUMNS.forEach((col, i) => {
    const cell = header.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: HEADER_FG } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_BG } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder();
    ws.getColumn(i + 1).width = col.width;
  });

  // Igual à tela: bloco estável pelo NCM recebido; trocar NCM não move a linha.
  const ordered = [...rows].sort((a, b) => {
    const ka = chaveVeio(a);
    const kb = chaveVeio(b);
    if (ka === 'sem-ncm' && kb !== 'sem-ncm') return -1;
    if (ka !== 'sem-ncm' && kb === 'sem-ncm') return 1;
    if (ka !== kb) return ka.localeCompare(kb);
    const ia = Number(a.indice ?? a.linha_origem ?? 0);
    const ib = Number(b.indice ?? b.linha_origem ?? 0);
    if (ia !== ib) return ia - ib;
    return String(a.descricao || '').localeCompare(String(b.descricao || ''));
  });

  let excelIdx = 2;
  let seq = 0;
  let i = 0;
  while (i < ordered.length) {
    const chave = chaveVeio(ordered[i]);
    const ncmFmt = chave === 'sem-ncm' ? 'sem NCM' : fmtNcm(chave) || chave;
    let j = i + 1;
    while (j < ordered.length) {
      if (chaveVeio(ordered[j]) !== chave) break;
      j += 1;
    }
    const qtd = j - i;

    const sep = ws.getRow(excelIdx);
    sep.height = 22;
    for (let c = 1; c <= COLUMNS.length; c++) {
      const cell = sep.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GROUP_BG } };
      cell.border = thinBorder();
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: GROUP_FG } };
      if (c === 1) {
        cell.value = `${ncmFmt} · ${qtd} ${qtd === 1 ? 'produto' : 'produtos'} com este NCM veio`;
      } else {
        cell.value = '';
      }
    }
    ws.mergeCells(excelIdx, 1, excelIdx, COLUMNS.length);
    excelIdx += 1;

    for (let k = i; k < j; k++) {
      seq += 1;
      const row = mapItem(ordered[k], seq);
      const excelRow = ws.getRow(excelIdx);
      const temAlerta = !!row.alerta;
      excelRow.height = Math.min(
        60,
        Math.max(20, 16 * Math.ceil(String(row.descricaoNcm || '').length / 48) + 4)
      );
      COLUMNS.forEach((col, ci) => {
        const cell = excelRow.getCell(ci + 1);
        cell.value = row[col.key] ?? '';
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: col.key === 'produto' || (col.key === 'alerta' && temAlerta),
          color: { argb: col.key === 'alerta' && temAlerta ? ALERT_FG : TEXT },
        };
        cell.border = thinBorder();
        const isVeio = col.key === 'ncmVeio';
        const isDepois = [
          'ncm',
          'descricaoNcm',
          'cstIcms',
          'cstPis',
          'cstCofins',
          'cfop',
          'cest',
          'cBenef',
          'cstReforma',
          'cClassTrib',
          'ibs',
          'cbs',
        ].includes(col.key);
        let bg = seq % 2 === 0 ? ZEBRA : WHITE;
        if (isVeio) bg = VEIO_BG;
        if (isDepois) bg = DEPOIS_BG;
        if (temAlerta && col.key === 'alerta') bg = ALERT_BG;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: ['produto', 'descricaoNcm', 'alerta'].includes(col.key) ? 'left' : 'center',
          wrapText: ['descricaoNcm', 'alerta'].includes(col.key),
        };
      });
      excelIdx += 1;
    }
    i = j;
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = {
  buildExportPlanilhaAtual,
};
