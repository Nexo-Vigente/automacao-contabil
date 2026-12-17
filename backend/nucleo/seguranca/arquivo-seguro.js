/**
 * Camada de segurança para upload de arquivo (hoje: PDF do Comprovante da Receita).
 *
 * Princípios:
 *  - Nunca EXECUTAMOS o PDF — só extraímos texto (pdf-parse), em MEMÓRIA, sem gravar em disco.
 *  - Validamos ANTES de processar: tamanho, tipo real (magic bytes) e conteúdo ativo perigoso.
 *
 * Vetores bloqueados (PDF malicioso comum): JavaScript, ações automáticas (OpenAction/AA),
 * Launch (abrir programa), arquivos embutidos, RichMedia/Flash, formulários XFA e PDF cifrado.
 * Padrões com regex (não includes) — comprovantes da Receita costumam ter "/AA" em bytes
 * inofensivos; só bloqueamos quando parece dicionário de ação real (/AA <<).
 */

const PADROES_PERIGOSOS = [
  /\/JavaScript\b/i,
  /\/JS\s*(\(|<|\/)/,
  /\/Launch\b/i,
  /\/OpenAction\b/i,
  /\/AA\s*<</,
  /\/EmbeddedFile\b/i,
  /\/EmbeddedFiles\b/i,
  /\/RichMedia\b/i,
  /\/XFA\b/i,
];

/** @deprecated — mantido só pra testes; use PADROES_PERIGOSOS */
const TOKENS_PERIGOSOS = [
  '/JavaScript', '/JS', '/Launch', '/OpenAction', '/AA',
  '/EmbeddedFile', '/EmbeddedFiles', '/RichMedia', '/XFA',
];

function erro(msg, status) {
  const e = new Error(msg);
  e.status = status;
  return e;
}

/**
 * Valida um buffer de PDF. Lança Error (com .status) se reprovar.
 * @param {Buffer} buffer
 * @param {{ maxBytes?: number }} [opts]
 */
function validarPdf(buffer, { maxBytes = 5 * 1024 * 1024 } = {}) {
  if (!buffer || !buffer.length) throw erro('Arquivo vazio.', 400);
  if (buffer.length > maxBytes) {
    throw erro(`Arquivo grande demais (máx ${Math.round(maxBytes / 1024 / 1024)}MB).`, 413);
  }
  if (buffer.slice(0, 5).toString('latin1') !== '%PDF-') {
    throw erro('O arquivo não é um PDF válido.', 415);
  }
  const conteudo = buffer.toString('latin1');
  if (/\/Encrypt\b/.test(conteudo)) {
    throw erro('PDF protegido/criptografado não é aceito. Envie o comprovante original.', 415);
  }
  const perigoso = PADROES_PERIGOSOS.find((re) => re.test(conteudo));
  if (perigoso) {
    throw erro('PDF com conteúdo ativo (script/ação automática) bloqueado por segurança.', 415);
  }
  return true;
}

module.exports = { validarPdf, TOKENS_PERIGOSOS, PADROES_PERIGOSOS };
