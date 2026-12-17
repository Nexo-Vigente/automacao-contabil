/**
 * Guarda o arquivo original do upload em disco (para export "Para cliente").
 */
const fs = require('fs');
const path = require('path');

const UPLOAD_ROOT = path.join(__dirname, '../../data/uploads/classificacao');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function extDoNome(nome) {
  const m = String(nome || '').toLowerCase().match(/\.(xlsx|xls|csv)$/);
  return m ? m[0] : '.xlsx';
}

/** Salva buffer e devolve caminho relativo a data/uploads. */
function salvarArquivoOriginal(loteId, buffer, nomeArquivo) {
  const dir = path.join(UPLOAD_ROOT, String(loteId));
  ensureDir(dir);
  const ext = extDoNome(nomeArquivo);
  const abs = path.join(dir, `original${ext}`);
  fs.writeFileSync(abs, buffer);
  return path.join(String(loteId), `original${ext}`);
}

function caminhoAbsoluto(arquivoPath) {
  if (!arquivoPath) return null;
  const abs = path.join(UPLOAD_ROOT, arquivoPath);
  if (!fs.existsSync(abs)) return null;
  return abs;
}

function lerArquivoOriginal(arquivoPath) {
  const abs = caminhoAbsoluto(arquivoPath);
  if (!abs) return null;
  return fs.readFileSync(abs);
}

module.exports = {
  UPLOAD_ROOT,
  salvarArquivoOriginal,
  caminhoAbsoluto,
  lerArquivoOriginal,
  extDoNome,
};
