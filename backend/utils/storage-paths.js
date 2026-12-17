/**
 * Paths de storage fiscal — sempre relativos ao root do módulo.
 * Evita quebrar download/auditoria quando o código muda de máquina (local ↔ VPS).
 *
 * Formato gravado no banco: "{empresaId}/{competencia}/{arquivo}"
 * Leitura: resolve contra storageRoot (env ou pasta padrão do módulo).
 */

const fs = require('fs');
const path = require('path');

/**
 * @param {string} storageRoot — pasta absoluta do módulo (lp/sn/mei/…)
 * @param {string|number} empresaId
 * @param {string} competencia — AAAAMM
 * @param {string} nomeArquivo — só o basename
 * @returns {string} path relativo seguro para gravar em JSONB
 */
function pathRelativoEntrega(empresaId, competencia, nomeArquivo) {
  const base = path.basename(String(nomeArquivo || 'arquivo.bin'));
  return `${String(empresaId)}/${String(competencia)}/${base}`;
}

/**
 * Resolve path absoluto a partir do relativo (ou absoluto legado).
 * @param {string} storageRoot
 * @param {string|number} empresaId
 * @param {string} competencia
 * @param {string|null|undefined} gravado — valor no JSONB
 * @returns {string|null}
 */
function resolverPathEntrega(storageRoot, empresaId, competencia, gravado) {
  if (!gravado) return null;
  const p = String(gravado);

  if (path.isAbsolute(p) && fs.existsSync(p)) return p;

  const candidatas = [];
  if (!path.isAbsolute(p)) {
    candidatas.push(path.join(storageRoot, p));
  }
  const base = path.basename(p);
  candidatas.push(path.join(storageRoot, String(empresaId), String(competencia), base));
  candidatas.push(path.join(storageRoot, base));

  for (const c of candidatas) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

/**
 * Escolhe o primeiro path existente entre candidatos do objeto `arquivos`.
 * @param {string} storageRoot
 * @param {string|number} empresaId
 * @param {string} competencia
 * @param {object|null} arquivos
 * @param {string[]} [chaves]
 * @returns {string|null}
 */
function resolverArquivoEntrega(storageRoot, empresaId, competencia, arquivos, chaves = ['recibo', 'guia', 'comprovante', 'principal']) {
  if (!arquivos) return null;
  for (const k of chaves) {
    const hit = resolverPathEntrega(storageRoot, empresaId, competencia, arquivos[k]);
    if (hit) return hit;
  }
  return null;
}

module.exports = {
  pathRelativoEntrega,
  resolverPathEntrega,
  resolverArquivoEntrega,
};
