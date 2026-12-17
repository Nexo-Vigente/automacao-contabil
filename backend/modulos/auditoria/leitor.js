/**
 * Leitor único da Auditoria — abre QUALQUER arquivo e devolve { texto, metodo, camadas }.
 *
 * Regra: recebeu arquivo → abre e lê, custe o que custar. Se um caminho não extrai,
 * tenta o próximo. Só falha (texto vazio) se for realmente ilegível.
 *   - PDF (texto/imagem/híbrido) → pdf-texto.service (pdf-parse → pdftotext → OCR por+eng)
 *   - JPG/PNG/… (foto/print)     → OCR direto na imagem
 *   - XML (NFS-e, e-Social…)     → texto entre as tags
 *   - TXT (export de prefeitura) → leitura direta
 */
const pdfTexto = require('../../services/pdf-texto.service');

const MIN_TEXTO = pdfTexto.MIN_TEXTO_UTIL || 30;
const EXT_IMAGEM = ['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp'];

function normalizar(raw) {
  return String(raw || '').replace(/\0/g, '').replace(/\s+/g, ' ').trim();
}

function extensaoDe(filename, buf) {
  const ext = String(filename || '').toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
  if (ext) return ext;
  if (buf?.length >= 4 && buf.slice(0, 4).toString('latin1') === '%PDF') return '.pdf';
  return '';
}

async function ler(buf, filename) {
  const camadas = [];
  const ext = extensaoDe(filename, buf);
  if (!buf?.length) return { texto: '', metodo: 'nenhum', camadas, ext };

  if (ext === '.pdf' || ext === '') {
    const r = await pdfTexto.extrairTextoDocumento(buf, { ext: '.pdf' });
    const texto = r.texto || '';
    if (texto.length > MIN_TEXTO || ext === '.pdf') {
      return { texto, metodo: r.metodo || 'nenhum', camadas: r.camadas || [], ext: ext || '.pdf' };
    }
    // ext desconhecida e não saiu texto como PDF → tenta ler como texto cru abaixo.
    camadas.push(...(r.camadas || []));
  }

  if (ext === '.txt') {
    const texto = normalizar(buf.toString('utf8'));
    camadas.push(`txt:${texto.length}`);
    return { texto, metodo: texto.length ? 'txt' : 'nenhum', camadas, ext };
  }

  if (ext === '.xml') {
    const texto = normalizar(buf.toString('utf8').replace(/<[^>]+>/g, ' '));
    camadas.push(`xml:${texto.length}`);
    return { texto, metodo: texto.length ? 'xml' : 'nenhum', camadas, ext };
  }

  if (EXT_IMAGEM.includes(ext)) {
    const texto = pdfTexto.extrairOcrImagem(buf, { ext }) || '';
    camadas.push(`ocr-imagem:${texto.length}`);
    return { texto, metodo: texto.length ? 'ocr-tesseract' : 'nenhum', camadas, ext };
  }

  // Último recurso: texto cru (ext desconhecida que não é PDF).
  const cru = normalizar(buf.toString('utf8'));
  camadas.push(`cru:${cru.length}`);
  return { texto: cru, metodo: cru.length ? 'texto-cru' : 'nenhum', camadas, ext };
}

module.exports = { ler, MIN_TEXTO };
