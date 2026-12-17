/**
 * Validação de conteúdo/nome no import de faturamento (XML/TXT).
 * Parsers são por regex (baixo risco de XXE), mas ainda bloqueamos ENTITY/DOCTYPE e binário.
 */

const MAX_BYTES = 28 * 1024 * 1024;

/** Só rejeita segmentos de path `..` (traversal), não nomes tipo `_.._contribuinte…`. */
function temTraversalPath(raw) {
  return String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .some((p) => p === '..');
}

function basenameSeguro(nome) {
  const raw = String(nome || '').replace(/\\/g, '/');
  if (!raw || raw.includes('\0') || temTraversalPath(raw)) return 'arquivo';
  const base = raw.split('/').filter(Boolean).pop() || 'arquivo';
  return base.slice(0, 240);
}

/**
 * Mantém caminho relativo (ex. `009/2026/01/nota.xml`) para competência da pasta.
 * Remove só traversal real; não corta `_.._` no nome da pasta do portal.
 */
function caminhoImportSeguro(nome) {
  const raw = String(nome || '').replace(/\\/g, '/').replace(/\0/g, '');
  if (!raw) return 'arquivo';
  if (temTraversalPath(raw)) return basenameSeguro(raw);
  const parts = raw.split('/').filter(Boolean);
  if (!parts.length) return 'arquivo';
  return parts.join('/').slice(0, 480);
}

/**
 * @param {string} conteudo
 * @param {string} [arquivo]
 * @returns {{ ok: true, arquivo: string } | { ok: false, status: number, error: string }}
 */
function validarConteudoImport(conteudo, arquivo = 'arquivo') {
  const nomePath = caminhoImportSeguro(arquivo);
  const nomeBase = basenameSeguro(arquivo);
  if (conteudo == null || typeof conteudo !== 'string') {
    return { ok: false, status: 400, error: 'Envie o campo conteudo com o arquivo XML ou TXT.' };
  }
  if (conteudo.length > MAX_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Arquivo muito grande (máx. ${MAX_BYTES / (1024 * 1024)} MB).`,
    };
  }
  const amostra = conteudo.slice(0, 8192);
  if (amostra.includes('\0')) {
    return { ok: false, status: 400, error: 'Arquivo binário rejeitado.' };
  }

  const semBom = conteudo.replace(/^\uFEFF/, '').trimStart();
  if (!semBom.trim()) {
    return {
      ok: false,
      status: 400,
      error: 'Arquivo vazio ou corrompido — exporte novamente no sistema emissor.',
      grupoErro: 'arquivo_vazio',
    };
  }
  const pareceTxtSp = /^[0-9A-Z|;\t ]{10,}/m.test(semBom.slice(0, 200)) && !semBom.startsWith('<');
  const pareceXml = /^<\?xml\b/i.test(semBom) || /^<[A-Za-z_!?/]/.test(semBom);
  // AD… SAT em Base64 (antes do expandirAdSatSeBase64 no confirm — ou se expand falhar)
  const compactB64 = semBom.replace(/\s+/g, '');
  const pareceAdSatB64 = !pareceXml
    && compactB64.length >= 40
    && /^[A-Za-z0-9+/]+=*$/.test(compactB64)
    && /^AD/i.test(nomeBase);

  if (pareceXml) {
    if (/<!DOCTYPE/i.test(amostra) || /<!ENTITY/i.test(amostra)) {
      return {
        ok: false,
        status: 400,
        error: 'XML com DOCTYPE/ENTITY bloqueado por segurança.',
      };
    }
    if (/\.(exe|dll|bat|cmd|ps1|vbs|js|html?|php|jar|wasm|scr)$/i.test(nomeBase)) {
      return { ok: false, status: 400, error: 'Nome de arquivo não permitido.' };
    }
    return { ok: true, arquivo: nomePath };
  }

  if (pareceAdSatB64) {
    return { ok: true, arquivo: nomePath };
  }

  // Preview de TXT/CSV identifica cada registro como `arquivo.csv#numero`.
  if (pareceTxtSp || /\.(txt|csv)(?:#.*)?$/i.test(nomeBase)) {
    return { ok: true, arquivo: nomePath };
  }

  return { ok: false, status: 400, error: 'Conteúdo não reconhecido como XML de nota nem TXT SP.' };
}

module.exports = {
  MAX_BYTES,
  basenameSeguro,
  caminhoImportSeguro,
  temTraversalPath,
  validarConteudoImport,
};
