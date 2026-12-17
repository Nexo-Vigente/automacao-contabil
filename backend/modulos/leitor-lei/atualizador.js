'use strict';

/**
 * Atualizador oficial do Leitor de Lei.
 *
 * A fronteira de segurança é deliberadamente pequena: o cliente não envia URL. Só
 * consultamos os índices oficiais abaixo e só baixamos PDFs apontados por eles.
 */
const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const pdfParse = require('pdf-parse');
const { parseArquivo } = require('./parser-lei');

const RAIZ = path.join(__dirname, '../../data/base_legal');
const MANIFESTO = path.join(RAIZ, 'atualizacoes-oficiais.json');
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 30000;

const FONTES = [
  { id: 'cgibs-atos', url: 'https://www.cgibs.gov.br/atos-conjuntos', pasta: 'infralegais', categoria: 'reforma-atos', desde: '2026-08-01' },
  { id: 'cgibs-atos-tecnicos', url: 'https://www.cgibs.gov.br/atos-tecnicos-conjuntos', pasta: 'infralegais', categoria: 'reforma-atos', desde: '2026-08-01' },
  { id: 'cgibs-resolucoes', url: 'https://www.cgibs.gov.br/resolucoes', pasta: 'infralegais', categoria: 'reforma-regulamento', desde: '2026-08-01' },
  { id: 'cgibs-regulamentos', url: 'https://www.cgibs.gov.br/regulamentos', pasta: 'infralegais', categoria: 'reforma-regulamento', desde: '2026-08-01' },
];

let atualizacaoEmCurso = null;

function limpar(texto) {
  return String(texto || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function semAcento(texto) {
  return limpar(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function dataIso(titulo) {
  const meses = { janeiro: '01', fevereiro: '02', marco: '03', abril: '04', maio: '05', junho: '06', julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12' };
  const m = semAcento(titulo).match(/\bDE\s+(\d{1,2})\s+DE\s+([A-Z]+)\s+DE\s+(\d{4})/i);
  if (!m || !meses[m[2].toLowerCase()]) return null;
  return `${m[3]}-${meses[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
}

function identificar(titulo) {
  const normal = semAcento(titulo).toUpperCase();
  const m = normal.match(/\b(ATO TECNICO CONJUNTO|ATO CONJUNTO|PORTARIA CONJUNTA|RESOLUCAO(?: CGIBS)?|REGULAMENTO)\s+(?:RFB\/CGIBS\s+|MF\/CGIBS\s+)?N[ºO°.]?\s*(\d+)[^\d]+(?:DE\s+)?(?:\d{1,2}\s+DE\s+[A-Z]+\s+DE\s+)?(20\d{2})\b/i);
  if (!m) return null;
  const prefixos = {
    'ATO TECNICO CONJUNTO': 'ATO_TECNICO_CONJUNTO_RFB_CGIBS',
    'ATO CONJUNTO': 'ATO_CONJUNTO_RFB_CGIBS',
    'PORTARIA CONJUNTA': 'PORTARIA_CONJUNTA_MF_CGIBS',
    'RESOLUCAO': 'RESOLUCAO_CGIBS',
    'RESOLUCAO CGIBS': 'RESOLUCAO_CGIBS',
    REGULAMENTO: 'REGULAMENTO_CGIBS',
  };
  const tipo = m[1].replace(/\s+/g, ' ');
  const numero = m[2];
  const ano = m[3];
  const arquivo = `${prefixos[tipo]}_${numero}_${ano}.txt`;
  const tituloCurto = tipo === 'RESOLUCAO' || tipo === 'RESOLUCAO CGIBS'
    ? `Resolução CGIBS ${numero}/${ano}`
    : tipo === 'PORTARIA CONJUNTA'
      ? `Portaria Conjunta MF/CGIBS ${numero}/${ano}`
      : tipo === 'ATO TECNICO CONJUNTO'
        ? `Ato Técnico Conjunto RFB/CGIBS ${numero}/${ano}`
        : tipo === 'ATO CONJUNTO'
          ? `Ato Conjunto RFB/CGIBS ${numero}/${ano}`
          : `Regulamento CGIBS ${numero}/${ano}`;
  return { arquivo, titulo: tituloCurto, numero, ano, data: dataIso(titulo) };
}

async function baixar(url, { binario = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const resposta = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'Nexo Automação Contábil/1.0 (monitor de legislacao oficial)' },
    });
    if (!resposta.ok) throw new Error(`fonte respondeu HTTP ${resposta.status}`);
    const hostFinal = new URL(resposta.url).hostname.toLowerCase();
    if (hostFinal !== 'cgibs.gov.br' && hostFinal !== 'www.cgibs.gov.br') {
      throw new Error('a fonte oficial redirecionou para um domínio não autorizado');
    }
    const tamanho = Number(resposta.headers.get('content-length') || 0);
    if (tamanho > MAX_PDF_BYTES) throw new Error('documento oficial excede 15 MB');
    if (!binario) return resposta.text();
    const buffer = Buffer.from(await resposta.arrayBuffer());
    if (buffer.length > MAX_PDF_BYTES) throw new Error('documento oficial excede 15 MB');
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

function ementaDoTexto(texto) {
  const inicio = String(texto || '').slice(0, 2500);
  const antesDaAutoridade = inicio.split(/\bO\s+(?:SECRETÁRIO|SUBSECRETÁRIO|PRESIDENTE|COMITÊ)\b/i)[0];
  return limpar(antesDaAutoridade
    .replace(/^.*?N[ºO°.]?\s*\d+.*?(?:20\d{2})[.\s]*/is, '')
    .replace(/\b(?:MINUTA DO|ATO CONJUNTO|ATO TÉCNICO CONJUNTO|RESOLUÇÃO)\b.*$/i, ''))
    .slice(0, 600);
}

function relevanteParaLeitor(item, ementa) {
  if (item.fonte !== 'cgibs-resolucoes') return true;
  const texto = semAcento(ementa).toLowerCase();
  const operacional = /regulament|tribut|contribuinte|documento fiscal|obrigac|arrecad|apurac|credito|aliquota|cadastro/.test(texto);
  const interno = /regimento|orcament|eleic|nomea|deleg|licitac/.test(texto);
  return operacional && !interno;
}

function descobrir(html, fonte) {
  const $ = cheerio.load(html);
  const itens = [];
  let ultimoCabecalho = '';
  $('h1,h2,h3,h4,h5,h6,a[href]').each((_, elemento) => {
    if (/^h[1-6]$/i.test(elemento.name)) {
      ultimoCabecalho = limpar($(elemento).text());
      return;
    }
    const href = $(elemento).attr('href');
    if (!href || !/\.pdf(?:$|\?)/i.test(href)) return;
    const titulo = ultimoCabecalho;
    const id = identificar(titulo);
    if (!id) return;
    if (fonte.desde && id.data && id.data < fonte.desde) return;
    itens.push({ ...id, fonte: fonte.id, pagina: fonte.url, pdf: new URL(href, fonte.url).href, pasta: fonte.pasta, categoria: fonte.categoria });
  });
  return [...new Map(itens.map((item) => [item.arquivo, item])).values()];
}

function lerManifesto() {
  try { return JSON.parse(fs.readFileSync(MANIFESTO, 'utf8')); } catch (_) { return { versao: 1, normas: {} }; }
}

function salvarManifesto(manifesto) {
  const tmp = `${MANIFESTO}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(manifesto, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, MANIFESTO);
}

async function importar(item) {
  const destino = path.join(RAIZ, item.pasta, item.arquivo);
  if (fs.existsSync(destino)) return { status: 'existente', item };
  const pdf = await baixar(item.pdf, { binario: true });
  if (pdf.slice(0, 5).toString() !== '%PDF-') throw new Error('o link oficial não devolveu um PDF');
  const extraido = await pdfParse(pdf);
  const texto = String(extraido.text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (texto.length < 150 || !/\bArt\.\s*\d+/i.test(texto)) throw new Error('o PDF não contém texto legal utilizável');
  const ementa = ementaDoTexto(texto);
  if (!relevanteParaLeitor(item, ementa)) return { status: 'fora-do-escopo', item };

  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const tmp = `${destino}.tmp`;
  fs.writeFileSync(tmp, `${texto}\n`, 'utf8');
  try {
    const doc = parseArquivo(tmp);
    if (!doc.artigos.length) throw new Error('nenhum artigo reconhecido');
    fs.renameSync(tmp, destino);
    return { status: 'nova', item, artigos: doc.artigos.length, ementa };
  } catch (erro) {
    try { fs.unlinkSync(tmp); } catch (_) { /* arquivo temporário já removido */ }
    throw new Error(`texto rejeitado pelo Leitor: ${erro.message}`);
  }
}

async function executar() {
  if (atualizacaoEmCurso) return atualizacaoEmCurso;
  atualizacaoEmCurso = (async () => {
    const manifesto = lerManifesto();
    const novas = [];
    const erros = [];
    let encontradas = 0;
    for (const fonte of FONTES) {
      try {
        const itens = descobrir(await baixar(fonte.url), fonte);
        encontradas += itens.length;
        for (const item of itens) {
          try {
            const resultado = await importar(item);
            if (resultado.status !== 'nova') continue;
            manifesto.normas[item.arquivo] = {
              titulo: item.titulo, nome: '', ementa: resultado.ementa || '', url: item.pdf,
              paginaOficial: item.pagina, data: item.data, categoria: item.categoria,
              fonte: item.fonte, importadoEm: new Date().toISOString(),
            };
            salvarManifesto(manifesto);
            novas.push({ slug: item.arquivo.replace(/\.txt$/i, '').toLowerCase().replace(/_/g, '-'), titulo: item.titulo, data: item.data, artigos: resultado.artigos });
          } catch (erro) {
            erros.push({ fonte: fonte.id, norma: item.titulo, erro: erro.message });
          }
        }
      } catch (erro) {
        erros.push({ fonte: fonte.id, erro: erro.message });
      }
    }
    return { fontes: FONTES.length, encontradas, novas, erros };
  })();
  try { return await atualizacaoEmCurso; } finally { atualizacaoEmCurso = null; }
}

module.exports = { executar, descobrir, identificar, FONTES, MANIFESTO };
