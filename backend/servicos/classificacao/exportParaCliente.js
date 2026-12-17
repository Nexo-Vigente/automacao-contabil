/**
 * Export "Para cliente" — devolve no formato da planilha que o cliente mandou,
 * com NCM/fiscais preenchidos. Linhas que alteramos ganham coluna CI_ALTEROU
 * + fundo amarelo (debug). Se não houver arquivo original (lote antigo),
 * gera um padrão de devolução preenchido.
 */
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const { digitosNcm, normHeader } = require('./planilhaParse');
const { lerArquivoOriginal } = require('./loteArquivo');
const { descricaoCadeiaTec } = require('./ncmSugestao');

const BORDER = 'FFD1D5DB';
const HEADER_BG = 'FF1F2937';
const HEADER_FG = 'FFFFFFFF';
const TEXT = 'FF111827';
const ZEBRA = 'FFF3F4F6';
const WHITE = 'FFFFFFFF';
const ALTER_HEADER_BG = 'FFF59E0B';

function thinBorder() {
  const s = { style: 'thin', color: { argb: BORDER } };
  return { top: s, left: s, bottom: s, right: s };
}

/** Mapeia cabeçalhos do cliente → campo nosso. */
const MAPA_COLS = [
  { campo: 'ncm', hints: ['ncm', 'classe fiscal', 'classificacao fiscal', 'class fiscal', 'codigo ncm'] },
  { campo: 'cstIcms', hints: ['cst icms', 'cst nfe', 'cst sat', 'csosn nfe', 'csosn', 'cst'] },
  { campo: 'cstPis', hints: ['pis cst nfe', 'pis cst', 'cst pis', 'cst pis cofins saida', 'cst_pis_cofins_saida'] },
  { campo: 'cstCofins', hints: ['cofins cst nfe', 'cofins cst', 'cst cofins', 'cst pis cofins saida', 'cst_pis_cofins_saida'] },
  { campo: 'cfop', hints: ['cfop nfe', 'cfop sat', 'cfop'] },
  { campo: 'cest', hints: ['cest'] },
  { campo: 'cBenef', hints: ['cbenef', 'cbnef', 'c benef'] },
  { campo: 'cstReforma', hints: ['cst reforma', 'cst ibs', 'cst cbs'] },
  { campo: 'cClassTrib', hints: ['cclasstrib', 'c class trib', 'classtrib'] },
  { campo: 'ibs', hints: ['ibs'] },
  { campo: 'cbs', hints: ['cbs'] },
];

function scoreHeader(norm, hints) {
  for (const h of hints) {
    if (norm === h) return 100;
    if (norm.includes(h)) return 80;
  }
  return 0;
}

function acharColunas(headersNorm) {
  const used = new Set();
  const map = {};
  for (const { campo, hints } of MAPA_COLS) {
    let best = -1;
    let bestScore = 0;
    headersNorm.forEach((h, i) => {
      if (used.has(i)) return;
      if (campo === 'cstIcms' && h.includes('pis')) return;
      if (campo === 'cstIcms' && h.includes('cofins')) return;
      if (campo === 'cstIcms' && h.includes('reforma')) return;
      const sc = scoreHeader(h, hints);
      if (sc > bestScore) {
        bestScore = sc;
        best = i;
      }
    });
    if (bestScore > 0) {
      map[campo] = best;
      if (
        (campo === 'cstPis' || campo === 'cstCofins') &&
        (headersNorm[best].includes('pis') && headersNorm[best].includes('cofins'))
      ) {
        map.cstPis = best;
        map.cstCofins = best;
      }
      used.add(best);
    }
  }
  return map;
}

function findHeaderRow(matrix) {
  const maxScan = Math.min(15, matrix.length);
  for (let i = 0; i < maxScan; i++) {
    const row = (matrix[i] || []).map((c) => normHeader(c));
    const filled = row.filter(Boolean).length;
    if (filled < 2) continue;
    if (row.some((h) => scoreHeader(h, MAPA_COLS[0].hints) > 0)) return i;
  }
  return 0;
}

function acharColDescCod(headersNorm) {
  let colDesc = -1;
  let colCod = -1;
  headersNorm.forEach((h, i) => {
    if (colDesc < 0 && (h.includes('descricao') || h === 'produto' || h.includes('produto'))) colDesc = i;
    if (colCod < 0 && (h === 'codigo' || h === 'cod' || h === 'cod.' || h === 'sku')) colCod = i;
  });
  return { colDesc, colCod };
}

function acharItemNaLinha(row, colDesc, colCod, byCodigo, byDesc, byLinha, excelLinha) {
  const cod = colCod >= 0 ? String(row[colCod] ?? '').trim() : '';
  if (cod && byCodigo.has(cod)) return byCodigo.get(cod);
  const desc = colDesc >= 0 ? String(row[colDesc] ?? '').trim().toLowerCase() : '';
  if (desc && byDesc.has(desc)) return byDesc.get(desc);
  if (byLinha.has(excelLinha)) return byLinha.get(excelLinha);
  return null;
}

function valorCampo(item, campo) {
  if (campo === 'ncm') return item.ncm_fmt || item.ncm || '';
  if (campo === 'descricaoOficial') {
    const dig = digitosNcm(item.ncm);
    return descricaoCadeiaTec(dig) || item.descricao_oficial || '';
  }
  const key = {
    cstIcms: 'cst_icms',
    cstPis: 'cst_pis',
    cstCofins: 'cst_cofins',
    cfop: 'cfop',
    cest: 'cest',
    cBenef: 'c_benef',
    cstReforma: 'cst_reforma',
    cClassTrib: 'c_class_trib',
    ibs: 'ibs',
    cbs: 'cbs',
  }[campo];
  return item[key] || '';
}

/** Colunas extras que sempre anexamos no fim (o XLS do cliente muitas vezes não tem). */
const COLUNAS_CI_EXTRA = [
  { campo: 'descricaoOficial', header: 'CI_Descricao_oficial_TEC', width: 48 },
  { campo: 'cstIcms', header: 'CI_CST_ICMS', width: 11 },
  { campo: 'cstPis', header: 'CI_CST_PIS', width: 10 },
  { campo: 'cstCofins', header: 'CI_CST_COFINS', width: 12 },
  { campo: 'cfop', header: 'CI_CFOP', width: 9 },
  { campo: 'cest', header: 'CI_CEST', width: 11 },
  { campo: 'cBenef', header: 'CI_cBenef', width: 12 },
  { campo: 'cstReforma', header: 'CI_CST_Reforma', width: 12 },
  { campo: 'cClassTrib', header: 'CI_cClassTrib', width: 12 },
  { campo: 'ibs', header: 'CI_IBS', width: 9 },
  { campo: 'cbs', header: 'CI_CBS', width: 9 },
];

/** Normaliza pra comparar “500 - texto…” × “500”. */
function chaveComparavel(campo, bruto) {
  const s = String(bruto ?? '').trim();
  if (!s) return '';
  if (campo === 'ncm') return digitosNcm(s).slice(0, 8);
  const antesTraco = s.split(/\s*[-–—]\s*/)[0].trim();
  const dig = String(antesTraco).replace(/\D/g, '');
  if (dig) return dig;
  return antesTraco.toLowerCase();
}

function campoMudou(campo, antigo, novo) {
  const n = String(novo ?? '').trim();
  if (!n) return false;
  const aKey = chaveComparavel(campo, antigo);
  const nKey = chaveComparavel(campo, novo);
  if (!nKey) return false;
  if (!aKey) return true; // preenchido o que estava vazio
  return aKey !== nKey;
}

/**
 * Preenche o arquivo original do cliente. Retorna buffer xlsx (ExcelJS)
 * com bloco CI_* no fim (TEC + fiscais).
 */
async function preencherOriginal(buffer, itens) {
  const wbIn = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = wbIn.SheetNames[0];
  const wsIn = wbIn.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json(wsIn, { header: 1, defval: '', raw: false });
  if (!matrix.length) throw new Error('Planilha original vazia');

  const hIdx = findHeaderRow(matrix);
  const headersNorm = (matrix[hIdx] || []).map((c) => normHeader(c));
  const colMap = acharColunas(headersNorm);
  const { colDesc, colCod } = acharColDescCod(headersNorm);

  const byLinha = new Map();
  const byCodigo = new Map();
  const byDesc = new Map();
  for (const it of itens) {
    if (it.linha_origem != null) byLinha.set(Number(it.linha_origem), it);
    const cod = String(it.codigo_item || '').trim();
    if (cod) byCodigo.set(cod, it);
    const desc = String(it.descricao || '').trim().toLowerCase();
    if (desc) byDesc.set(desc, it);
  }

  let maxCols = 0;
  for (const row of matrix) {
    if (Array.isArray(row) && row.length > maxCols) maxCols = row.length;
  }
  for (let r = 0; r < matrix.length; r++) {
    if (!matrix[r]) matrix[r] = [];
    while (matrix[r].length < maxCols) matrix[r].push('');
  }

  const colExtraStart = maxCols;
  COLUNAS_CI_EXTRA.forEach((col, i) => {
    matrix[hIdx][colExtraStart + i] = col.header;
  });
  const lastCol = colExtraStart + COLUNAS_CI_EXTRA.length - 1;

  for (let r = hIdx + 1; r < matrix.length; r++) {
    const excelLinha = r + 1;
    const row = matrix[r] || [];
    while (matrix[r].length <= lastCol) matrix[r].push('');

    const it = acharItemNaLinha(row, colDesc, colCod, byCodigo, byDesc, byLinha, excelLinha);
    if (!it) continue;

    for (const [campo, colIdx] of Object.entries(colMap)) {
      const val = valorCampo(it, campo);
      if (val === '' || val == null) continue;
      const antigo = matrix[r][colIdx];
      if (!campoMudou(campo, antigo, val)) continue;
      if (campo === 'ncm') {
        const atual = String(antigo ?? '');
        const sep = atual.indexOf(' - ');
        if (sep > 0 && it.descricao_oficial) {
          matrix[r][colIdx] = `${String(val).replace(/\D/g, '')} - ${String(it.descricao_oficial).slice(0, 80)}`;
        } else if (sep > 0) {
          matrix[r][colIdx] = `${String(val).replace(/\D/g, '')}${atual.slice(sep)}`;
        } else {
          matrix[r][colIdx] = val;
        }
      } else {
        matrix[r][colIdx] = val;
      }
    }

    COLUNAS_CI_EXTRA.forEach((col, i) => {
      matrix[r][colExtraStart + i] = valorCampo(it, col.campo) || '';
    });
  }

  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet((sheetName || 'Planilha').slice(0, 31), {
    views: [{ state: 'frozen', ySplit: hIdx + 1 }],
  });

  const totalCols = lastCol + 1;
  for (let r = 0; r < matrix.length; r++) {
    const excelRow = ws.getRow(r + 1);
    const isHeader = r === hIdx;
    for (let c = 0; c < totalCols; c++) {
      const cell = excelRow.getCell(c + 1);
      const raw = matrix[r][c];
      cell.value = raw == null || raw === '' ? '' : raw;
      cell.border = thinBorder();
      const isCiCol = c >= colExtraStart;
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: isHeader,
        color: { argb: isHeader ? HEADER_FG : TEXT },
      };
      let bg = WHITE;
      if (isHeader) {
        bg = isCiCol ? ALTER_HEADER_BG : HEADER_BG;
      } else if (r % 2 === 0) {
        bg = ZEBRA;
      }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.alignment = {
        vertical: 'middle',
        wrapText: isCiCol && !isHeader && c === colExtraStart,
      };
    }
    excelRow.height = isHeader ? 22 : 18;
  }

  COLUNAS_CI_EXTRA.forEach((col, i) => {
    ws.getColumn(colExtraStart + i + 1).width = col.width;
  });
  for (let c = 1; c <= Math.min(8, colExtraStart); c++) {
    if (!ws.getColumn(c).width) ws.getColumn(c).width = c === 3 ? 32 : 14;
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Fallback: padrão de devolução (quando não há arquivo original). */
async function buildPadraoCliente({ rows }) {
  const COLUMNS = [
    { key: 'descricao', header: 'Produto', width: 36 },
    { key: 'codigo_item', header: 'Código', width: 10 },
    { key: 'ncm_bruto', header: 'NCM original', width: 12 },
    { key: 'ncm_fmt', header: 'NCM', width: 12 },
    { key: 'descricao_oficial', header: 'CI_Descricao_oficial_TEC', width: 48 },
    { key: 'cst_icms', header: 'CST ICMS', width: 10 },
    { key: 'cst_pis', header: 'CST PIS', width: 10 },
    { key: 'cst_cofins', header: 'CST COFINS', width: 11 },
    { key: 'cfop', header: 'CFOP', width: 9 },
    { key: 'cest', header: 'CEST', width: 11 },
    { key: 'c_benef', header: 'cBenef', width: 12 },
    { key: 'cst_reforma', header: 'CST Reforma', width: 12 },
    { key: 'c_class_trib', header: 'cClassTrib', width: 12 },
    { key: 'ibs', header: 'IBS', width: 9 },
    { key: 'cbs', header: 'CBS', width: 9 },
  ];

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Para cliente', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const header = ws.getRow(1);
  header.height = 24;
  COLUMNS.forEach((col, i) => {
    const cell = header.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: HEADER_FG } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: col.key === 'descricao_oficial' || col.key.startsWith('cst') || ['cfop','cest','c_benef','c_class_trib','ibs','cbs'].includes(col.key) ? ALTER_HEADER_BG : HEADER_BG },
    };
    cell.border = thinBorder();
    ws.getColumn(i + 1).width = col.width;
  });

  const ordered = [...rows].sort((a, b) => {
    const ka = digitosNcm(a.ncm_bruto) || 'sem';
    const kb = digitosNcm(b.ncm_bruto) || 'sem';
    if (ka === 'sem' && kb !== 'sem') return -1;
    if (ka !== 'sem' && kb === 'sem') return 1;
    return ka.localeCompare(kb) || String(a.descricao || '').localeCompare(String(b.descricao || ''));
  });

  ordered.forEach((r, idx) => {
    const excelRow = ws.getRow(2 + idx);
    excelRow.height = 20;
    COLUMNS.forEach((col, i) => {
      const cell = excelRow.getCell(i + 1);
      let v = r[col.key];
      if (col.key === 'ncm_fmt') v = r.ncm_fmt || r.ncm || '';
      if (col.key === 'descricao_oficial') {
        v = descricaoCadeiaTec(digitosNcm(r.ncm)) || r.descricao_oficial || '';
      }
      if (col.key === 'ncm_bruto') {
        const d = digitosNcm(r.ncm_bruto);
        v = d && d !== '00000000' ? (r.ncm_bruto || d) : '';
      }
      cell.value = v == null ? '' : v;
      cell.font = { name: 'Calibri', size: 10, color: { argb: TEXT } };
      cell.border = thinBorder();
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: idx % 2 ? ZEBRA : WHITE },
      };
    });
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * @returns {{ buffer: Buffer, nomeSufixo: string, aviso?: string }}
 */
async function buildExportParaCliente({ lote, rows }) {
  const bufOrig = lerArquivoOriginal(lote.arquivo_path);
  if (bufOrig) {
    try {
      const buffer = await preencherOriginal(bufOrig, rows);
      return { buffer, nomeSufixo: 'para_cliente' };
    } catch (err) {
      const buffer = await buildPadraoCliente({ rows });
      return {
        buffer,
        nomeSufixo: 'para_cliente',
        aviso: `Original ilegível (${err.message}); gerado padrão preenchido`,
      };
    }
  }
  const buffer = await buildPadraoCliente({ rows });
  return {
    buffer,
    nomeSufixo: 'para_cliente',
    aviso: 'Lote sem arquivo original — padrão de devolução preenchido',
  };
}

module.exports = {
  buildExportParaCliente,
  buildPadraoCliente,
};
