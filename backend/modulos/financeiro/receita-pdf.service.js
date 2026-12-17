/**
 * Extrai dados do "Comprovante de Inscrição e de Situação Cadastral" (PDF da Receita).
 *
 * O quê: lê o texto do PDF (pdf-parse) e devolve o MESMO shape da consulta BrasilAPI
 *        (razao_social, cnpj, cnae_fiscal, endereço, situação...), pra reusar o cadastro.
 * Por quê: empresa recém-aberta ainda não aparece na consulta — o contador tem o PDF.
 */

const pdfParse = require('pdf-parse');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const segredos = require('../../nucleo/seguranca/segredos');

const soDig = (s) => String(s || '').replace(/\D/g, '');
const limpo = (v) => {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return !s || /^\*+$/.test(s) ? null : s;
};
const dataBr = (s) => {
  const v = String(s || '').trim();
  let m = v.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = v.match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};
const cnaeCod = (s) => {
  const d = soDig(s);
  return d.length === 7 ? Number(d) : null;
};

function pick(texto, re) {
  const m = texto.match(re);
  return m ? limpo(m[1]) : null;
}

/** Formato CNAE no comprovante: 45.11-1/02 ou 86.30-5-04 (barra ou hífen). */
const RE_CNAE_FMT = /(\d{2}\.\d{2}-\d[\/\-]\d{2})/;

/** Extrai linhas CNAE (código + descrição) de um bloco de texto. */
function extrairCnaesDoBloco(bloco) {
  const s = String(bloco || '').trim();
  if (!s) return [];
  const itens = [];
  const re = /(\d{2}\.\d{2}-\d[\/\-]\d{2})\s*(?:-\s*|–\s*|—\s*)?\s*(.*?)(?=\d{2}\.\d{2}-\d[\/\-]\d{2}|$)/gs;
  let m;
  while ((m = re.exec(s)) !== null) {
    const cod = cnaeCod(m[1]);
    let desc = limpo(m[2]);
    if (desc) desc = desc.replace(/\s*\(Dispensada\s*\*?\)\s*$/i, '').trim() || desc;
    if (cod && desc && !/n[ãa]o informada/i.test(desc)) {
      itens.push({ codigo: cod, descricao: desc });
    }
  }
  if (!itens.length) {
    const m2 = s.match(RE_CNAE_FMT);
    if (m2) {
      const cod = cnaeCod(m2[1]);
      if (cod) itens.push({ codigo: cod, descricao: null });
    }
  }
  return itens;
}

function parseCnaePrincipal(t) {
  const blocoSec = t.match(
    /ATIVIDADE ECON[ÔO]MICA PRINCIPAL\s+([\s\S]*?)\s+C[ÓO]DIGO E DESCRI[ÇC][ÃA]O DAS ATIVIDADES ECON[ÔO]MICAS SECUND[ÁA]RIAS/i,
  );
  const blocoNat = t.match(
    /ATIVIDADE ECON[ÔO]MICA PRINCIPAL\s+([\s\S]*?)\s+C[ÓO]DIGO E DESCRI[ÇC][ÃA]O DA NATUREZA JUR[ÍI]DICA/i,
  );
  const bloco = blocoSec ? blocoSec[1] : (blocoNat ? blocoNat[1] : null);
  if (!bloco) return { codigo: null, descricao: null };
  const linhas = extrairCnaesDoBloco(bloco);
  if (!linhas.length) return { codigo: null, descricao: null };
  return { codigo: linhas[0].codigo, descricao: linhas[0].descricao };
}

function parseCnaesSecundarios(t) {
  const secBloco = t.match(
    /ATIVIDADES ECON[ÔO]MICAS SECUND[ÁA]RIAS\s+([\s\S]*?)\s+C[ÓO]DIGO E DESCRI[ÇC][ÃA]O DA NATUREZA JUR[ÍI]DICA/i,
  );
  if (!secBloco) return [];
  return extrairCnaesDoBloco(secBloco[1]);
}

async function extrair(buffer, { slug, cnpjHint } = {}) {
  let text = '';
  try { ({ text } = await pdfParse(buffer)); } catch (_) { text = ''; }
  if (text && text.trim().length > 40) {
    try { return parseTexto(text, { cnpjHint }); } catch (_) { /* sem texto útil → OCR/IA */ }
  }
  // PDF escaneado: OCR local (pdftoppm + tesseract) antes de gastar IA
  const ocr = extrairTextoOcr(buffer);
  if (ocr && ocr.trim().length > 40) {
    try {
      const d = parseTexto(ocr, { cnpjHint });
      d.origem = 'pdf-ocr';
      return d;
    } catch (_) { /* OCR incompleto → IA */ }
  }
  return extrairComIA(buffer, slug);
}

/**
 * OCR local para comprovante CNPJ escaneado (sem API).
 * Requer `pdftoppm` e `tesseract` no PATH.
 */
function extrairTextoOcr(buffer) {
  const pdftoppm = whichBin('pdftoppm');
  const tesseract = whichBin('tesseract');
  if (!pdftoppm || !tesseract) return '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cnpj-ocr-'));
  const pdfPath = path.join(dir, 'doc.pdf');
  const prefix = path.join(dir, 'page');
  try {
    fs.writeFileSync(pdfPath, buffer);
    execFileSync(pdftoppm, ['-png', '-r', '200', pdfPath, prefix], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60000,
    });
    const pngs = fs.readdirSync(dir)
      .filter((f) => f.startsWith('page') && f.endsWith('.png'))
      .sort();
    let texto = '';
    for (const f of pngs) {
      const out = execFileSync(
        tesseract,
        [path.join(dir, f), 'stdout', '-l', 'por+eng', '--psm', '6'],
        { encoding: 'utf8', timeout: 90000, maxBuffer: 8 * 1024 * 1024 },
      );
      texto += `\n${out}`;
    }
    return texto;
  } catch (_) {
    return '';
  } finally {
    try {
      for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
      fs.rmdirSync(dir);
    } catch (_) { /* ignore */ }
  }
}

function whichBin(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter);
  for (const d of dirs) {
    const p = path.join(d, name);
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch (_) { /* ignore */ }
  }
  // macOS Homebrew fallbacks
  for (const p of [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) { /* ignore */ }
  }
  return null;
}

function extrairJson(txt) {
  const s = String(txt || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return {};
  try { return JSON.parse(s.slice(i, j + 1)); } catch (_) { return {}; }
}

function normalizarIA(j) {
  const o = j || {};
  const sec = Array.isArray(o.cnaes_secundarios)
    ? o.cnaes_secundarios
      .map((c) => ({ codigo: cnaeCod(c && (c.codigo != null ? c.codigo : c)), descricao: limpo(c && c.descricao) }))
      .filter((c) => c.codigo)
    : null;
  return {
    cnpj: soDig(o.cnpj),
    razao_social: limpo(o.razao_social) || '',
    nome_fantasia: limpo(o.nome_fantasia),
    porte: limpo(o.porte),
    natureza_juridica: limpo(o.natureza_juridica),
    codigo_natureza_juridica: o.codigo_natureza_juridica != null ? (Number(soDig(o.codigo_natureza_juridica)) || null) : null,
    cnae_fiscal: cnaeCod(o.cnae_fiscal),
    cnae_fiscal_descricao: limpo(o.cnae_fiscal_descricao),
    cnaes_secundarios: sec && sec.length ? sec : null,
    data_inicio_atividade: dataBr(o.data_inicio_atividade),
    logradouro: limpo(o.logradouro),
    numero: limpo(o.numero),
    complemento: limpo(o.complemento),
    cep: soDig(o.cep) || null,
    bairro: limpo(o.bairro),
    municipio: limpo(o.municipio),
    uf: limpo(o.uf),
    email: (limpo(o.email) || '').toLowerCase() || null,
    ddd_telefone_1: limpo(o.ddd_telefone_1),
    ente_federativo_responsavel: limpo(o.ente_federativo_responsavel),
    descricao_situacao_cadastral: limpo(o.descricao_situacao_cadastral),
    data_situacao_cadastral: dataBr(o.data_situacao_cadastral),
    qsa: null,
    capital_social: null,
    origem: 'pdf-ia',
  };
}

async function extrairComIA(buffer, slug) {
  const apiKey = segredos.chaveAnthropic(slug);
  if (!apiKey) {
    const e = new Error('Não consegui ler este PDF (sem texto) e a leitura por IA não está configurada.');
    e.status = 422;
    throw e;
  }
  const client = new Anthropic({ apiKey });
  const modelo = segredos.obter('ANTHROPIC_MODEL', 'claude-haiku-4-5');
  const instrucao = 'Este PDF é um "Comprovante de Inscrição e de Situação Cadastral" (CNPJ) da Receita Federal. '
    + 'Extraia os dados e responda APENAS com um JSON válido (sem markdown, sem texto fora do JSON), usando null quando faltar. Campos: '
    + 'cnpj (só números), razao_social, nome_fantasia, porte, natureza_juridica, codigo_natureza_juridica, '
    + 'cnae_fiscal (código, ex.: "7719-5/99"), cnae_fiscal_descricao, cnaes_secundarios (array de {codigo, descricao}), '
    + 'data_inicio_atividade (AAAA-MM-DD), logradouro, numero, complemento, cep, bairro, municipio, uf, email, ddd_telefone_1, '
    + 'ente_federativo_responsavel, descricao_situacao_cadastral, data_situacao_cadastral (AAAA-MM-DD).';

  let resp;
  try {
    resp = await client.messages.create({
      model: modelo,
      max_tokens: 1500,
      messages: [{
        role: 'user',
        content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') } },
          { type: 'text', text: instrucao },
        ],
      }],
    });
  } catch (err) {
    const e = new Error(`Não consegui ler o PDF por IA: ${err.message}`);
    e.status = 502;
    throw e;
  }

  const txt = (resp.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const dados = normalizarIA(extrairJson(txt));
  if (dados.cnpj.length !== 14) {
    const e = new Error('Não reconheci este PDF como um Comprovante de Inscrição (CNPJ) da Receita.');
    e.status = 422;
    throw e;
  }
  return dados;
}

function extrairCnpjDoTexto(t) {
  let m = String(t || '').match(/N[ÚU]MERO DE INSCRI[ÇC][ÃA]O\s+([\d.\/\-\s]{14,24})/i);
  if (m) {
    const d = soDig(m[1]);
    if (d.length === 14) return d;
  }
  // OCR às vezes troca hífen por ponto no final: 43.883.805/0001.33
  m = String(t || '').match(/(\d{2}\.\d{3}\.\d{3}\/\d{4}[-.]\d{2})/);
  if (m) return soDig(m[1]);
  m = String(t || '').match(/(?<!\d)(\d{14})(?!\d)/);
  if (m) return m[1];
  return '';
}

function parseTexto(text, { cnpjHint } = {}) {
  const t = String(text || '').replace(/\r/g, ' ').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();

  const ehComprovante = /COMPROVANTE DE INSCRI[ÇC][ÃA]O/i.test(t)
    || /CADASTRO NACIONAL DA PESSOA JUR[ÍI]DICA/i.test(t)
    || /ATIVIDADE ECON[ÔO]MICA PRINCIPAL/i.test(t);
  let cnpj = extrairCnpjDoTexto(t);
  const hint = soDig(cnpjHint);
  if (cnpj.length !== 14 && hint.length === 14) cnpj = hint;
  if (!ehComprovante || cnpj.length !== 14) {
    const e = new Error('Não reconheci este PDF como um Comprovante de Inscrição da Receita. Envie o comprovante oficial (CNPJ).');
    e.status = 422;
    throw e;
  }

  const cnaePrincipal = parseCnaePrincipal(t);
  const secundarios = parseCnaesSecundarios(t);

  const natureza = t.match(/NATUREZA JUR[ÍI]DICA\s+([\d.\-]+)\s*-\s*(.*?)\s+LOGRADOURO/i);

  return {
    cnpj,
    // Layout novo da Receita: "DATA DE CONSTITUIÇÃO" fica entre o nome e o título do estabelecimento.
    razao_social: pick(t, /NOME EMPRESARIAL\s+(.*?)\s+(?:DATA DE CONSTITUI[ÇC][ÃA]O|T[ÍI]TULO DO ESTABELECIMENTO)/i) || '',
    nome_fantasia: pick(t, /\(NOME DE FANTASIA\)\s*(.*?)\s+PORTE\b/i),
    porte: pick(t, /\bPORTE\s+(.*?)\s+C[ÓO]DIGO E DESCRI[ÇC][ÃA]O DA ATIVIDADE ECON[ÔO]MICA PRINCIPAL/i),
    natureza_juridica: natureza ? limpo(natureza[2]) : null,
    codigo_natureza_juridica: natureza ? Number(soDig(natureza[1])) || null : null,
    cnae_fiscal: cnaePrincipal.codigo,
    cnae_fiscal_descricao: cnaePrincipal.descricao,
    cnaes_secundarios: secundarios.length ? secundarios : null,
    // Layout antigo: "DATA DE ABERTURA"; layout novo: "DATA DE INSCRIÇÃO NO CNPJ".
    data_inicio_atividade: dataBr(pick(t, /DATA DE (?:ABERTURA|INSCRI[ÇC][ÃA]O NO CNPJ)\s+(\d{2}\/\d{2}\/\d{4})/i)),
    logradouro: pick(t, /LOGRADOURO\s+(.*?)\s+N[ÚU]MERO\b/i),
    numero: pick(t, /LOGRADOURO\s+.*?\bN[ÚU]MERO\s+(.*?)\s+COMPLEMENTO/i),
    complemento: pick(t, /COMPLEMENTO\s+(.*?)\s+CEP\b/i),
    cep: soDig(pick(t, /\bCEP\s+([\d.\-]+)\s+BAIRRO/i)) || null,
    bairro: pick(t, /BAIRRO\/DISTRITO\s+(.*?)\s+MUNIC[ÍI]PIO/i),
    municipio: pick(t, /MUNIC[ÍI]PIO\s+(.*?)\s+UF\b/i),
    uf: pick(t, /\bUF\s+([A-Z]{2})\b/),
    email: (pick(t, /ENDERE[ÇC]O ELETR[ÔO]NICO\s+(\S+@\S+\.\S+)/i) || '').toLowerCase() || null,
    ddd_telefone_1: pick(t, /TELEFONE\s+([\d()\-\s]+?)\s+(?:ENTE FEDERATIVO|SITUA[ÇC][ÃA]O)/i),
    ente_federativo_responsavel: pick(t, /ENTE FEDERATIVO RESPONS[ÁA]VEL \(EFR\)\s*(.*?)\s+SITUA[ÇC][ÃA]O CADASTRAL/i),
    descricao_situacao_cadastral: pick(t, /SITUA[ÇC][ÃA]O CADASTRAL\s+([A-ZÇÃÁ]+)\s+DATA DA SITUA[ÇC][ÃA]O/i),
    data_situacao_cadastral: dataBr(pick(t, /DATA DA SITUA[ÇC][ÃA]O CADASTRAL\s+(\d{2}\/\d{2}\/\d{4})/i)),
    qsa: null,
    capital_social: null,
    origem: 'pdf-comprovante',
  };
}

module.exports = {
  extrair, parseTexto, extrairCnaesDoBloco, parseCnaePrincipal, parseCnaesSecundarios, extrairTextoOcr,
};
