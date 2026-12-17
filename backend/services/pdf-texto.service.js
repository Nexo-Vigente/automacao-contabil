/**
 * Extração de texto de PDF — camadas: pdf-parse → pdftotext → OCR (tesseract).
 * DAMSP São Paulo e guias escaneadas não têm camada de texto; OCR é obrigatório.
 */
const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let pdfParse;
try {
  pdfParse = require('pdf-parse');
} catch {
  pdfParse = null;
}

const MIN_TEXTO_UTIL = 30;

function cmdDisponivel(cmd) {
  try {
    execSync(`which ${cmd}`, { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

function langsEmDir(dir) {
  if (!dir) return { por: false, eng: false };
  return {
    por: fs.existsSync(path.join(dir, 'por.traineddata')),
    eng: fs.existsSync(path.join(dir, 'eng.traineddata')),
  };
}

/**
 * Escolhe a 1ª pasta candidata que REALMENTE contém por/eng.traineddata.
 * TESSDATA_PREFIX tem prioridade, mas só se contiver os idiomas — não confiar cegamente.
 * Se nenhuma tiver idioma, cai na 1ª que existe (idiomaOcr() barra com erro claro depois).
 */
function tessdataDir() {
  // Pastas fixas + as versionadas do apt (tesseract 5 na VPS instala em
  // /usr/share/tesseract-ocr/5/tessdata — não bastava a 4.00; era a raiz da recorrência).
  let versionadas = [];
  try {
    const base = '/usr/share/tesseract-ocr';
    versionadas = fs
      .readdirSync(base)
      .map((v) => path.join(base, v, 'tessdata'))
      .filter((d) => fs.existsSync(d));
  } catch {
    versionadas = [];
  }
  const candidatos = [
    process.env.TESSDATA_PREFIX,
    '/opt/homebrew/share/tessdata',
    '/usr/local/share/tessdata',
    '/usr/share/tesseract-ocr/5/tessdata',
    '/usr/share/tesseract-ocr/4.00/tessdata',
    ...versionadas,
    '/usr/share/tessdata',
  ].filter(Boolean);

  const comLang = candidatos.find((d) => {
    if (!fs.existsSync(d)) return false;
    const { por, eng } = langsEmDir(d);
    return por || eng;
  });
  if (comLang) return comLang;

  return candidatos.find((d) => fs.existsSync(d)) || candidatos[0] || '/opt/homebrew/share/tessdata';
}

/**
 * Nunca retorna um idioma cujo .traineddata não existe.
 * Se nenhum existir, lança erro CLARO (em vez de tentar 'eng' e o tesseract
 * falhar com o críptico "Failed loading language 'eng'").
 */
function idiomaOcr() {
  const dir = tessdataDir();
  const { por, eng } = langsEmDir(dir);
  if (por && eng) return 'por+eng';
  if (por) return 'por';
  if (eng) return 'eng';
  throw new Error(
    `Tesseract sem idioma instalado em "${dir}". ` +
      'Instale os idiomas: macOS → `brew install tesseract-lang`; ' +
      'Linux → `apt install tesseract-ocr-por tesseract-ocr-eng`; ' +
      'ou aponte TESSDATA_PREFIX para uma pasta que contenha por.traineddata/eng.traineddata.'
  );
}

function idiomaOcrOuNull() {
  try {
    return idiomaOcr();
  } catch {
    return null;
  }
}

function normalizarTexto(raw) {
  return String(raw || '')
    .replace(/\0/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function extrairPdfParse(buf) {
  if (!pdfParse || !buf?.length) return '';
  try {
    const parsed = await pdfParse(buf);
    return normalizarTexto(parsed.text);
  } catch {
    return '';
  }
}

function withTempPdf(buf, fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-pdf-'));
  const pdfPath = path.join(tmpDir, 'doc.pdf');
  fs.writeFileSync(pdfPath, buf);
  try {
    return fn(pdfPath, tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function extrairPdftotext(buf) {
  if (!cmdDisponivel('pdftotext')) return '';
  return withTempPdf(buf, (pdfPath) => {
    try {
      const out = execFileSync(
        'pdftotext',
        ['-layout', '-enc', 'UTF-8', pdfPath, '-'],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
      );
      return normalizarTexto(out);
    } catch {
      return '';
    }
  });
}

function extrairOcr(buf, { dpi = 220, maxPaginas = 12 } = {}) {
  if (!cmdDisponivel('tesseract') || !cmdDisponivel('pdftoppm')) return '';
  const lang = idiomaOcr(); // lança erro claro se não houver por/eng instalado
  const env = { ...process.env, TESSDATA_PREFIX: tessdataDir() };

  return withTempPdf(buf, (pdfPath, tmpDir) => {
    const primeiraBase = path.join(tmpDir, 'primeira');
    const ocrImagem = (imgPath) => {
      try {
        return execFileSync(
          'tesseract',
          [imgPath, 'stdout', '-l', lang, '--psm', '6'],
          { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, env, timeout: 30_000 }
        );
      } catch {
        return '';
      }
    };
    try {
      // Caminho quente: documentos fiscais põem CNPJ, PA e tipo na primeira
      // página. Não penaliza todo upload por páginas de detalhamento.
      execFileSync(
        'pdftoppm',
        ['-png', '-r', String(dpi), '-f', '1', '-l', '1', '-singlefile', pdfPath, primeiraBase],
        { stdio: 'pipe', maxBuffer: 16 * 1024 * 1024, timeout: 60_000 }
      );
      const primeira = normalizarTexto(ocrImagem(`${primeiraBase}.png`));
      if (primeira.length > MIN_TEXTO_UTIL || maxPaginas <= 1) return primeira;

      // Fallback progressivo: só percorre as páginas restantes quando a capa/
      // primeira página realmente não produziu texto útil.
      const imgBase = path.join(tmpDir, 'page');
      execFileSync(
        'pdftoppm',
        ['-png', '-r', String(dpi), '-f', '2', '-l', String(maxPaginas), pdfPath, imgBase],
        { stdio: 'pipe', maxBuffer: 16 * 1024 * 1024, timeout: 60_000 }
      );
      const paginas = fs.readdirSync(tmpDir)
        .filter((nome) => /^page-\d+\.png$/.test(nome))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
      const textos = paginas.map((nome) => ocrImagem(path.join(tmpDir, nome)));
      return normalizarTexto([primeira, ...textos].join('\n'));
    } catch {
      return '';
    }
  });
}

/**
 * OCR direto de imagem (JPG/PNG/…) — foto da guia no celular, print de tela.
 * Reaproveita o resolvedor robusto de tessdata/idioma. Aditivo: não afeta
 * o caminho de PDF. Usado pelo leitor único da Auditoria.
 */
function extrairOcrImagem(buf, { ext = '.png' } = {}) {
  if (!cmdDisponivel('tesseract') || !buf?.length) return '';
  const lang = idiomaOcr(); // lança erro claro se não houver por/eng instalado
  const env = { ...process.env, TESSDATA_PREFIX: tessdataDir() };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-img-'));
  const imgPath = path.join(tmpDir, `img${String(ext).toLowerCase()}`);
  try {
    fs.writeFileSync(imgPath, buf);
    const out = execFileSync(
      'tesseract',
      [imgPath, 'stdout', '-l', lang, '--psm', '6'],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, env }
    );
    return normalizarTexto(out);
  } catch {
    return '';
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * @returns {Promise<{ texto: string, metodo: string, camadas: string[] }>}
 */
async function extrairTextoDocumento(buf, { ext = '.pdf' } = {}) {
  const camadas = [];
  if (!buf?.length || !String(ext).toLowerCase().endsWith('.pdf')) {
    return { texto: '', metodo: 'nenhum', camadas };
  }

  let texto = await extrairPdfParse(buf);
  camadas.push(`pdf-parse:${texto.length}`);
  if (texto.length > MIN_TEXTO_UTIL) {
    return { texto, metodo: 'pdf-parse', camadas };
  }

  texto = extrairPdftotext(buf);
  camadas.push(`pdftotext:${texto.length}`);
  if (texto.length > MIN_TEXTO_UTIL) {
    return { texto, metodo: 'pdftotext', camadas };
  }

  texto = extrairOcr(buf);
  camadas.push(`ocr-tesseract:${texto.length}`);
  if (texto.length > MIN_TEXTO_UTIL) {
    return { texto, metodo: 'ocr-tesseract', camadas };
  }

  return { texto, metodo: texto.length > 0 ? 'ocr-tesseract-parcial' : 'nenhum', camadas };
}

function ferramentasDisponiveis() {
  return {
    pdfParse: !!pdfParse,
    pdftotext: cmdDisponivel('pdftotext'),
    pdftoppm: cmdDisponivel('pdftoppm'),
    tesseract: cmdDisponivel('tesseract'),
    ocrLang: idiomaOcrOuNull(),
  };
}

module.exports = {
  extrairTextoDocumento,
  extrairPdfParse,
  extrairPdftotext,
  extrairOcr,
  extrairOcrImagem,
  ferramentasDisponiveis,
  MIN_TEXTO_UTIL,
};
