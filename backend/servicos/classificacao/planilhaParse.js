/**
 * Parse planilha do cliente → linhas { descricao, ncmBruto, ncm, codigoItem, extras }.
 * Detecta colunas por cabeçalho (genérico).
 */
const XLSX = require('xlsx');

function stripAccents(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normHeader(h) {
  return stripAccents(String(h || '').trim().toLowerCase())
    .replace(/\s+/g, ' ')
    .replace(/[._]/g, ' ');
}

function digitosNcm(raw) {
  if (raw == null || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const asInt = Math.trunc(raw);
    const s = String(asInt);
    if (s.length <= 8) return s.padStart(8, '0');
    return s.replace(/\D/g, '').slice(0, 8);
  }
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length >= 8) return digits.slice(0, 8);
  if (digits.length > 0) return digits.padStart(8, '0');
  return '';
}

const NCM_HINTS = [
  'ncm',
  'classe fiscal',
  'classificacao fiscal',
  'class fiscal',
  'codigo ncm',
];
const DESC_HINTS = [
  'descricao curta',
  'descricao comercial',
  'descricao',
  'produto',
  'nome',
  'item',
];
const COD_HINTS = ['codigo', 'cod', 'cod.', 'sku'];

/**
 * Rodapé de notas × produto sem NCM. Os dois chegam como linha de uma coluna só,
 * mas só um é serviço: "COMBO 1" e "KIDS" são produtos; "• CFOP: assume-se venda…" é texto de apoio.
 * O que separa: marcador de nota, palavra de seção, ou frase longa demais para
 * ser nome de produto.
 */
const MARCADOR_NOTA = /^\s*[•‣·▪*+–—-]\s/;
const PALAVRA_SECAO = /^\s*(notas?|observa[çc][õo]es|obs\.?|base legal|fonte|legenda|importante|aten[çc][ãa]o|metodologia|resumo|crit[ée]rios?|premissas?)\b/i;
const MAX_NOME_PRODUTO = 80;

function ehLinhaDeNota(texto, celulasPreenchidas) {
  const t = String(texto || '').trim();
  if (!t) return false;
  if (MARCADOR_NOTA.test(t)) return true;
  if (PALAVRA_SECAO.test(t)) return true;
  // Nome de produto não passa de ~80 caracteres; frase de rodapé passa.
  if (celulasPreenchidas <= 1 && t.length > MAX_NOME_PRODUTO) return true;
  return false;
}

function scoreHeader(norm, hints) {
  for (const h of hints) {
    if (norm === h) return 100;
    if (norm.includes(h)) return 80;
  }
  return 0;
}

function pickCol(headers, hints, used) {
  let best = -1;
  let bestScore = 0;
  headers.forEach((h, i) => {
    if (used.has(i)) return;
    const sc = scoreHeader(h, hints);
    if (sc > bestScore) {
      bestScore = sc;
      best = i;
    }
  });
  return bestScore > 0 ? best : -1;
}

/**
 * Achados: algumas planilhas têm título nas primeiras linhas (hortifruti).
 * Procura a linha de cabeçalho mais próxima do topo com ≥2 colunas preenchidas
 * e pelo menos um hint de NCM ou descrição.
 */
function findHeaderRow(matrix) {
  const maxScan = Math.min(15, matrix.length);
  let bestIdx = 0;
  let bestScore = -1;
  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    const filled = row.filter((c) => c != null && String(c).trim() !== '').length;
    if (filled < 2) continue;
    const norms = row.map(normHeader);
    let score = filled;
    for (const n of norms) {
      score += scoreHeader(n, NCM_HINTS) > 0 ? 50 : 0;
      score += scoreHeader(n, DESC_HINTS) > 0 ? 40 : 0;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
}

/**
 * Nota fiscal de planilha real: a aba de produtos nem sempre é a primeira.
 * `Lista_Produtos_CORRIGIDA_Reforma_Tributaria.xlsx` abre em "Resumo e
 * Metodologia" e os 1.079 produtos estão em "Produtos Corrigidos" — pegar a
 * aba [0] fazia o arquivo inteiro falhar com "nenhum produto encontrado".
 * Escolhe a aba com mais linhas de produto abaixo de um cabeçalho reconhecível.
 */
function escolherAba(wb) {
  let melhor = null;
  for (const nome of wb.SheetNames) {
    const matrix = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, defval: '', raw: true });
    if (!matrix.length) continue;
    const hIdx = findHeaderRow(matrix);
    const headers = (matrix[hIdx] || []).map(normHeader);
    const temNcm = headers.some((h) => scoreHeader(h, NCM_HINTS) > 0);
    const temDesc = headers.some((h) => scoreHeader(h, DESC_HINTS) > 0);
    const linhas = matrix.slice(hIdx + 1)
      .filter((r) => (r || []).some((c) => c != null && String(c).trim() !== '')).length;
    const nota = linhas + (temNcm ? 1000 : 0) + (temDesc ? 1000 : 0);
    if (!melhor || nota > melhor.nota) melhor = { nome, matrix, hIdx, nota };
  }
  return melhor;
}

function parseBuffer(buffer, originalName) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const escolha = escolherAba(wb);
  if (!escolha) {
    const s0 = wb.SheetNames[0];
    return { itens: [], meta: { arquivo: originalName, sheet: s0, total: 0 } };
  }
  const sheetName = escolha.nome;
  const matrix = escolha.matrix;

  const headerRowIdx = escolha.hIdx;
  const headerRaw = matrix[headerRowIdx] || [];
  const headers = headerRaw.map(normHeader);
  const used = new Set();

  let colNcm = pickCol(headers, NCM_HINTS, used);
  if (colNcm >= 0) used.add(colNcm);
  let colDesc = pickCol(headers, DESC_HINTS, used);
  if (colDesc >= 0) used.add(colDesc);
  let colCod = pickCol(headers, COD_HINTS, used);
  if (colCod >= 0) used.add(colCod);

  // Colunas vazias + Produto + NCM
  if (colNcm < 0 || colDesc < 0) {
    headers.forEach((h, i) => {
      if (colNcm < 0 && (h === 'ncm' || h.includes('ncm'))) colNcm = i;
      if (colDesc < 0 && (h === 'produto' || h.includes('produto') || h.includes('descricao')))
        colDesc = i;
    });
  }

  const itens = [];
  // Nada some calado: o que o parser descarta fica registrado no meta.
  const ignoradas = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const allEmpty = row.every((c) => c == null || String(c).trim() === '');
    if (allEmpty) continue;

    const ncmBruto = colNcm >= 0 ? row[colNcm] : '';
    const ncm = digitosNcm(ncmBruto);
    const descricao = colDesc >= 0 ? String(row[colDesc] ?? '').trim() : '';
    const codigoItem = colCod >= 0 ? String(row[colCod] ?? '').trim() : '';

    if (!descricao && !ncm) continue;

    const preenchidas = row.filter((c) => c != null && String(c).trim() !== '').length;
    if (!ncm && ehLinhaDeNota(descricao, preenchidas)) {
      ignoradas.push({ linha: r + 1, texto: descricao.slice(0, 120), motivo: 'linha de nota/rodapé' });
      continue;
    }

    /**
     * Linha SEM NCM não é descartada. Antes ela sumia em silêncio: produtos
     * sem NCM desapareciam sem ninguém avisar. Agora entram no lote e seguem para a
     * sugestão por nome; o que não der para resolver aparece na tela e no export
     * como pendência.
     * `00000000` é NCM zerado do cliente — vale como ausente, não como código.
     */
    const ncmUtil = ncm && ncm.length === 8 && ncm !== '00000000' ? ncm : '';

    itens.push({
      linhaOrigem: r + 1,
      codigoItem: codigoItem || null,
      descricao: descricao || '(sem descrição)',
      ncmBruto: ncmBruto == null ? '' : String(ncmBruto),
      ncm: ncmUtil,
    });
  }

  return {
    itens,
    meta: {
      arquivo: originalName,
      sheet: sheetName,
      headerRow: headerRowIdx + 1,
      colNcm: colNcm >= 0 ? headerRaw[colNcm] : null,
      colDesc: colDesc >= 0 ? headerRaw[colDesc] : null,
      colCod: colCod >= 0 ? headerRaw[colCod] : null,
      total: itens.length,
      abas: undefined,
      ignoradas,
      totalIgnoradas: ignoradas.length,
    },
  };
}

module.exports = {
  parseBuffer,
  digitosNcm,
  normHeader,
};
