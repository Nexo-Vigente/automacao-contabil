/**
 * Busca a agenda oficial do mês (ato declaratório + planilha xlsx), salva em
 * backend/agendas/MM_YYYY/ (ato_declaratorio.txt + planilha.xlsx) e popula
 * ato_declaratorio e agenda_mensal no banco.
 *
 * Uso: node scripts/fetch-agenda-oficial.js [--year=2026] [--month=1] [--force]
 * Sem args: próximo mês (quando dia >= 25) ou mês atual.
 * Retorno: 0 = dados salvos, 1 = página sem ato/planilha (ou mês ainda sem página), 2 = só ato (parcial).
 */
// Polyfill File (Node 18): Puppeteer/undici exigem, mas Node 18 não tem global File
if (typeof globalThis.File === 'undefined') {
  globalThis.File = class File {
    constructor(bits, name, opts) {
      this.name = name || '';
      this.size = Array.isArray(bits) ? bits.length : (bits && bits.byteLength) || 0;
      this.type = (opts && opts.type) || '';
      this.lastModified = (opts && opts.lastModified) || Date.now();
    }
  };
}
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs').promises;
const path = require('path');
const fetch = require('node-fetch');
const { load } = require('cheerio');
const XLSX = require('xlsx');
const { poolReferencia: pool } = require('../config/database');

const AGENDAS_DIR = path.join(__dirname, '..', 'agendas');

const BASE_URL = 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria';
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MESES_NOME = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DELAY_MS = 400;

function parseArgs() {
  const args = process.argv.slice(2);
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  let force = false;
  for (const a of args) {
    if (a.startsWith('--year=')) year = parseInt(a.slice(7), 10);
    if (a.startsWith('--month=')) month = parseInt(a.slice(8), 10);
    if (a === '--force' || a === '-f') force = true;
  }
  return { year, month, force };
}

function monthSlug(month) {
  return MESES[Number(month) - 1] || 'janeiro';
}

/** Variantes de slug: a CMS da RF às vezes publica com maiúscula (ex.: Agosto vs agosto). */
function monthSlugVariants(month) {
  const slug = monthSlug(month);
  const capitalizado = slug.charAt(0).toUpperCase() + slug.slice(1);
  return [...new Set([slug, capitalizado])];
}

function isPaginaInexistente(html, status) {
  if (status === 404) return true;
  if (!html || !String(html).trim()) return true;
  return /desculpe,\s*mas esta página não existe/i.test(html)
    || /página que você estava tentando acessar não existe/i.test(html);
}

/** Pasta do mês: agendas/01_2026 */
function monthFolderName(year, month) {
  return `${String(month).padStart(2, '0')}_${year}`;
}

async function ensureMonthDir(year, month) {
  const dir = path.join(AGENDAS_DIR, monthFolderName(year, month));
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; NexoAutomacaoContabil-Agenda/1.1)',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

async function fetchHtmlResponse(url) {
  const res = await fetch(url, { headers: FETCH_HEADERS });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text, url };
}

/**
 * Resolve a URL real do mês na RF (case-insensitive).
 * Índice do ano → href canônico; senão tenta slug minúsculo e capitalizado.
 * Retorna null se a página do mês ainda não existir.
 */
async function resolveMonthPage(year, month) {
  const slug = monthSlug(month);
  const candidates = [];

  try {
    const indexUrl = `${BASE_URL}/${year}`;
    const idx = await fetchHtmlResponse(indexUrl);
    if (idx.ok && !isPaginaInexistente(idx.text, idx.status)) {
      const $ = load(idx.text);
      $('a[href]').each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        if (!href) return;
        let full;
        try {
          full = href.startsWith('http') ? href : new URL(href, indexUrl).href;
        } catch (_) {
          return;
        }
        const m = full.match(new RegExp(`/agenda-tributaria/${year}/([^/#?]+)`, 'i'));
        if (!m) return;
        if (String(m[1]).toLowerCase() === slug.toLowerCase()) {
          candidates.push(full);
        }
      });
    }
  } catch (err) {
    console.warn('[Agenda oficial] Índice do ano indisponível:', err.message);
  }

  for (const variant of monthSlugVariants(month)) {
    candidates.push(`${BASE_URL}/${year}/${variant}`);
  }

  const tried = new Set();
  for (const url of candidates) {
    const key = url.replace(/\/$/, '');
    if (tried.has(key.toLowerCase())) continue;
    tried.add(key.toLowerCase());
    try {
      const page = await fetchHtmlResponse(url);
      if (page.ok && !isPaginaInexistente(page.text, page.status)) {
        if (url !== `${BASE_URL}/${year}/${slug}`) {
          console.log(`[Agenda oficial] URL do mês resolvida por casing: ${url}`);
        }
        return { html: page.text, monthUrl: url };
      }
    } catch (err) {
      console.warn('[Agenda oficial] Falha ao tentar', url, '-', err.message);
    }
  }

  return null;
}

async function fetchBuffer(url) {
  const res = await fetch(url, { headers: FETCH_HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const buf = await res.arrayBuffer();
  return Buffer.from(buf);
}

/**
 * Extrai da página do mês: link do Ato Declaratório (normasinternet2) e do Anexo (.xlsx).
 */
function extractAtoAndAnexo(html, baseUrl) {
  const $ = load(html);
  let atoUrl = null;
  let anexoUrl = null;
  let documentRef = null;

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    const text = $(el).text().trim();
    if (!href) return;
    let full;
    try {
      full = href.startsWith('http') ? href : new URL(href, baseUrl).href;
    } catch (_) {
      return;
    }
    if (full.includes('normasinternet2.receita.fazenda.gov.br') && /consulta\/externa\/\d+/.test(full)) {
      atoUrl = full;
      const m = full.match(/consulta\/externa\/(\d+)/);
      if (m) documentRef = m[1];
    }
    // Anexo da agenda: historicamente .xlsx; desde jul/2026 a Receita às vezes usa URL .pdf
    // mas o arquivo baixado continua sendo planilha (content-type xlsx, assinatura PK).
    const textoAnexo = text.toLowerCase().includes('anexo');
    const ehXlsx = /\.xlsx$/i.test(full);
    const ehPdfAnexoAgenda = textoAnexo && full.includes('agenda-tributaria') && /\.pdf$/i.test(full);
    if (ehXlsx || ehPdfAnexoAgenda) {
      anexoUrl = full;
    }
  });

  return { atoUrl, anexoUrl, documentRef };
}

/** Remove do texto do ato: nomes de ícones da página (Material Icons etc.) e disclaimer duplicado. */
function limparTextoAto(texto) {
  const linhas = String(texto).split(/\r?\n/);
  const ignorar = /^(keyboard_arrow_up|event_available|event|format_list_bulleted|expand_more|arrow_back)$/i;
  const disclaimer = /\*\s*Este texto não substitui o publicado oficialmente\.?/i;
  let disclaimerIncluido = false;
  const out = [];
  for (const linha of linhas) {
    const t = linha.trim();
    if (!t) {
      out.push('');
      continue;
    }
    if (ignorar.test(t)) continue;
    if (disclaimer.test(t)) {
      if (disclaimerIncluido) continue;
      disclaimerIncluido = true;
    }
    out.push(linha);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Abre a URL do ato na SPA normasinternet2 e extrai o texto completo do ato (não é PDF).
 * Usa Puppeteer porque o conteúdo é carregado por JavaScript.
 */
async function fetchAtoTexto(atoUrl) {
  const puppeteer = require('puppeteer');
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    await page.goto(atoUrl, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForFunction(
      () => document.body && (document.body.innerText.includes('DECLARA') || document.body.innerText.includes('Art. 1º') || document.body.innerText.includes('Art. 1°')),
      { timeout: 15000 }
    ).catch(() => null);
    await new Promise((r) => setTimeout(r, 2000));
    const texto = await page.evaluate(() => {
      const main = document.querySelector('[class*="conteudo"]') || document.querySelector('main') || document.querySelector('article') || document.body;
      return (main && main.innerText) ? main.innerText.trim() : document.body.innerText.trim();
    });
    return texto ? limparTextoAto(texto) : null;
  } catch (err) {
    return null;
  } finally {
    if (browser) await browser.close();
  }
}

/** Normaliza texto para busca (minúsculo, sem acentos). */
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim();
}

/** Mapeia cabeçalho do xlsx para índice da coluna. */
function colIndex(header, patterns) {
  const h = header.map((c) => norm(c));
  for (const p of patterns) {
    const i = h.findIndex((cell) => p(cell));
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * Extrai URL de hyperlink da célula (SheetJS: cell.l.Target).
 */
function getCellHyperlink(ws, rowIndex, colIndex) {
  if (colIndex < 0) return null;
  const ref = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
  const cell = ws[ref];
  if (!cell || !cell.l) return null;
  const url = (cell.l.Target || cell.l.target || '').trim();
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) return null;
  return url;
}

/**
 * Mapeia nome da aba da planilha Receita para valor de origem_aba.
 * Primeira aba = tributos, segunda = declarações; também detecta por nome.
 */
function origemAbaFromSheetName(sheetName, index) {
  const nome = norm(sheetName || '');
  if (nome.includes('declar')) return 'declaracoes';
  if (nome.includes('tribut')) return 'tributos';
  return index === 0 ? 'tributos' : index === 1 ? 'declaracoes' : 'tributos';
}

/**
 * Parseia uma aba do xlsx no padrão Receita Tributos (colunas de dia, código, descrição, etc.).
 * Retorna array de objetos (sem origem_aba).
 */
function parseSheetTributosToRows(ws) {
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (!raw.length) return [];

  const idx = {
    dia: colIndex(raw[0], [(c) => c.includes('dia') && (c.includes('vencimento') || c.includes('entrega'))]),
    codigo: colIndex(raw[0], [(c) => c.includes('codigo') && c.includes('receita')]),
    grupo: colIndex(raw[0], [(c) => c.includes('grupo') && c.includes('tributo')]),
    descricao: colIndex(raw[0], [(c) => c.includes('descricao')]),
    periodo: colIndex(raw[0], [(c) => c.includes('periodo') && c.includes('apuracao')]),
    periodicidade: colIndex(raw[0], [(c) => c.includes('periodicidade')]),
    documento: colIndex(raw[0], [(c) => c.includes('documento') && c.includes('arrecadacao')]),
    categoria: colIndex(raw[0], [(c) => c.includes('categoria') && c.includes('declaracao')]),
    origem: colIndex(raw[0], [(c) => c.includes('origem') && c.includes('escrituracao')]),
    fundamentacao: colIndex(raw[0], [(c) => c.includes('fundamentacao')]),
  };

  const rows = [];
  for (let i = 1; i < raw.length; i++) {
    const row = raw[i];
    const get = (k) => (idx[k] >= 0 ? String(row[idx[k]] ?? '').trim() : '');
    const dia = get('dia');
    const codigo = get('codigo');
    const grupo = get('grupo');
    const descricao = get('descricao');
    const periodo = get('periodo');
    if (!descricao && !codigo && !grupo) continue;
    const fundamentacaoTexto = get('fundamentacao') || null;
    const fundamentacaoUrl = getCellHyperlink(ws, i, idx.fundamentacao) || null;
    rows.push({
      dia_vencimento: dia || null,
      codigo_receita: codigo || null,
      grupo_tributo: grupo || null,
      descricao: descricao || null,
      periodo_apuracao: periodo || null,
      periodicidade: get('periodicidade') || null,
      documento_arrecadacao: get('documento') || null,
      categoria_declaracao: get('categoria') || null,
      origem_escrituracao: get('origem') || null,
      fundamentacao_legal: fundamentacaoTexto,
      fundamentacao_legal_url: fundamentacaoUrl,
      data_entrega_texto: dia || null,
    });
  }
  return rows;
}

/**
 * Parseia a aba "Declarações" da planilha Receita.
 * Colunas: Prazo de Apresentação | Interessado | Declarações, Demonstrativos e Documentos | Período de Referência | Base Normativa
 * Mapeia para o mesmo formato da agenda_mensal (campos não existentes na aba ficam null).
 */
function parseSheetDeclaracoesToRows(ws) {
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (!raw.length) return [];

  const h = raw[0].map((c) => norm(c));
  const idx = {
    prazo: h.findIndex((c) => c.includes('prazo') && c.includes('apresentacao')),
    interessado: h.findIndex((c) => c.includes('interessado')),
    declaracoes: h.findIndex((c) => (c.includes('declarac') || c.includes('demonstrativo')) && (c.includes('documento') || c.length > 5)),
    periodo: h.findIndex((c) => c.includes('periodo') && c.includes('referencia')),
    baseNormativa: h.findIndex((c) => c.includes('base') && c.includes('normativa')),
  };

  const rows = [];
  for (let i = 1; i < raw.length; i++) {
    const row = raw[i];
    const get = (k) => (idx[k] >= 0 ? String(row[idx[k]] ?? '').trim() : '');
    const prazo = get('prazo');
    const descricao = get('declaracoes');
    if (!descricao) continue;
    const periodo = get('periodo');
    const fundamentacaoTexto = get('baseNormativa') || null;
    const fundamentacaoUrl = getCellHyperlink(ws, i, idx.baseNormativa) || null;
    const interessado = get('interessado');
    const diaTexto = prazo || null;
    rows.push({
      dia_vencimento: diaTexto,
      codigo_receita: null,
      grupo_tributo: interessado || null,
      descricao: descricao || null,
      periodo_apuracao: periodo || null,
      periodicidade: null,
      documento_arrecadacao: null,
      categoria_declaracao: null,
      origem_escrituracao: null,
      fundamentacao_legal: fundamentacaoTexto,
      fundamentacao_legal_url: fundamentacaoUrl,
      data_entrega_texto: diaTexto,
    });
  }
  return rows;
}

/**
 * Parseia o xlsx da Receita: aba Tributos (padrão obrigações) e aba Declarações (layout próprio).
 * Retorna array de objetos com campo origem_aba ('tributos' | 'declaracoes').
 */
function parseXlsxToRows(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetNames = wb.SheetNames || [];
  const allRows = [];

  for (let i = 0; i < sheetNames.length; i++) {
    const name = sheetNames[i];
    const origemAba = origemAbaFromSheetName(name, i);
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = origemAba === 'declaracoes' ? parseSheetDeclaracoesToRows(ws) : parseSheetTributosToRows(ws);
    for (const r of rows) {
      allRows.push({ ...r, origem_aba: origemAba });
    }
  }

  return allRows;
}

/** Converte dia (número 1-31), "10/02", "10/02/2026" ou texto em DATE quando possível. */
function parseDataEntrega(texto, year, month) {
  if (texto == null || texto === '') return null;
  const s = String(texto).trim();
  const onlyDay = /^\d{1,2}$/.test(s);
  if (onlyDay) {
    const d = parseInt(s, 10);
    if (d >= 1 && d <= 31) {
      try {
        const date = new Date(year, month - 1, d);
        if (isNaN(date.getTime())) return null;
        return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      } catch (_) {
        return null;
      }
    }
    return null;
  }
  const dma = s.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  if (!dma) return null;
  const d = parseInt(dma[1], 10);
  const m = parseInt(dma[2], 10);
  const y = dma[3] ? parseInt(dma[3], 10) : year;
  if (m !== month && !dma[3]) return null;
  try {
    const date = new Date(y, m - 1, d);
    if (isNaN(date.getTime())) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  } catch (_) {
    return null;
  }
}

async function upsertAto(year, month, url, documentRef) {
  await pool.query(
    `INSERT INTO ato_declaratorio (year, month, url, document_ref, fetched_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (year, month) DO UPDATE SET url = EXCLUDED.url, document_ref = EXCLUDED.document_ref, fetched_at = NOW()`,
    [year, month, url, documentRef || null]
  );
}

async function updateAtoConteudo(year, month, conteudoTexto) {
  await pool.query(
    `UPDATE ato_declaratorio SET conteudo_texto = $1, fetched_at = NOW() WHERE year = $2 AND month = $3`,
    [conteudoTexto || null, year, month]
  );
}

function trimVal(v, max) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
}

async function replaceAgendaMensal(year, month, rows, anexoUrl) {
  await pool.query('DELETE FROM agenda_mensal WHERE year = $1 AND month = $2', [year, month]);
  if (rows.length === 0) return;
  const cols = 'year, month, dia_vencimento, codigo_receita, grupo_tributo, descricao, periodo_apuracao, periodicidade, documento_arrecadacao, categoria_declaracao, origem_escrituracao, fundamentacao_legal, fundamentacao_legal_url, data_entrega, anexo_url, origem_aba';
  for (const r of rows) {
    const dataEntrega = parseDataEntrega(r.data_entrega_texto || r.dia_vencimento, year, month);
    const origemAba = r.origem_aba === 'declaracoes' ? 'declaracoes' : 'tributos';
    await pool.query(
      `INSERT INTO agenda_mensal (${cols}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::date, $15, $16)`,
      [
        year,
        month,
        trimVal(r.dia_vencimento, 80),
        trimVal(r.codigo_receita, 20),
        trimVal(r.grupo_tributo, 120),
        r.descricao || null,
        r.periodo_apuracao || null,
        trimVal(r.periodicidade, 50),
        trimVal(r.documento_arrecadacao, 80),
        trimVal(r.categoria_declaracao, 120),
        trimVal(r.origem_escrituracao, 120),
        r.fundamentacao_legal || null,
        r.fundamentacao_legal_url || null,
        dataEntrega,
        anexoUrl,
        origemAba,
      ]
    );
  }
}

async function run() {
  const { year, month, force } = parseArgs();
  const slug = monthSlug(month);

  console.log(`[Agenda oficial] ${year}/${month} (${slug}) – resolvendo URL na RF…`);

  const resolved = await resolveMonthPage(year, month);
  if (!resolved) {
    console.log('[Agenda oficial] Página ainda sem "Ato Declaratório" ou "Anexo (obrigações acessórias)". Tentar novamente depois.');
    pool.end();
    process.exit(1);
  }

  const { html, monthUrl } = resolved;
  console.log(`[Agenda oficial] Página do mês: ${monthUrl}`);
  await sleep(DELAY_MS);

  const { atoUrl, anexoUrl, documentRef } = extractAtoAndAnexo(html, monthUrl);

  if (!atoUrl && !anexoUrl) {
    console.log('[Agenda oficial] Página ainda sem "Ato Declaratório" ou "Anexo (obrigações acessórias)". Tentar novamente depois.');
    pool.end();
    process.exit(1);
  }

  const dir = await ensureMonthDir(year, month);
  console.log('[Agenda oficial] Pasta:', path.relative(path.join(__dirname, '..'), dir));

  let savedAto = false;
  let savedPlanilha = false;

  if (atoUrl) {
    const exist = await pool.query('SELECT 1 FROM ato_declaratorio WHERE year = $1 AND month = $2', [year, month]);
    if (force || exist.rows.length === 0) {
      await upsertAto(year, month, atoUrl, documentRef);
      console.log('[Agenda oficial] Baixando texto do ato (normasinternet2)...');
      const atoTexto = await fetchAtoTexto(atoUrl);
      await updateAtoConteudo(year, month, atoTexto);
      const cabecalho = [
        `Ato Declaratório Executivo (CORAT) – ${month}/${year}`,
        '',
        `document_ref: ${documentRef || '-'}`,
        `url: ${atoUrl}`,
        `fetched_at: ${new Date().toISOString()}`,
        '',
        '--- TEXTO DO ATO ---',
        '',
      ].join('\n');
      const conteudo = atoTexto ? cabecalho + atoTexto : cabecalho + '(Texto não obtido; abra o link acima no navegador.)';
      await fs.writeFile(path.join(dir, 'ato_declaratorio.txt'), conteudo, 'utf8');
      savedAto = true;
      console.log('[Agenda oficial] Ato declaratório salvo (banco + ato_declaratorio.txt com texto completo)');
    } else {
      console.log('[Agenda oficial] Ato já existe para o mês. Use --force para atualizar.');
    }
  }

  if (anexoUrl) {
    const exist = await pool.query('SELECT 1 FROM agenda_mensal WHERE year = $1 AND month = $2', [year, month]);
    if (force || exist.rows.length === 0) {
      const buffer = await fetchBuffer(anexoUrl);
      await sleep(DELAY_MS);
      await fs.writeFile(path.join(dir, 'planilha.xlsx'), buffer);
      const rows = parseXlsxToRows(buffer);
      await replaceAgendaMensal(year, month, rows, anexoUrl);
      savedPlanilha = true;
      const nTributos = rows.filter((r) => r.origem_aba !== 'declaracoes').length;
      const nDeclaracoes = rows.filter((r) => r.origem_aba === 'declaracoes').length;
      console.log('[Agenda oficial] Planilha salva (banco + planilha.xlsx):', rows.length, 'obrigações (tributos:', nTributos, '| declarações:', nDeclaracoes, ').');
    } else {
      console.log('[Agenda oficial] Agenda mensal já existe para o mês. Use --force para atualizar.');
    }
  }

  pool.end();
  // A planilha de obrigações é o que enche a agenda. Se ela veio (anexo publicado), é sucesso pleno.
  if (anexoUrl) {
    console.log('[Agenda oficial] Concluído.');
    process.exit(0);
  }
  // Só o Ato saiu: a Receita ainda não publicou a planilha de obrigações deste mês → PARCIAL (exit 2).
  if (atoUrl) {
    console.log('[Agenda oficial] PARCIAL: Ato Declaratório publicado, mas a planilha de obrigações ainda não foi publicada pela Receita.');
    process.exit(2);
  }
  process.exit(1);
}

run().catch((err) => {
  console.error(err);
  pool.end();
  process.exit(1);
});
