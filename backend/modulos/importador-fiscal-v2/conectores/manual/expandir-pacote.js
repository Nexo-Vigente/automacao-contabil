'use strict';

const AdmZip = require('adm-zip');
const unzipper = require('unzipper');

function caminhoZipSeguro(nome) {
  const normalizado = String(nome || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalizado || normalizado.includes('\0') || normalizado.startsWith('/')) return null;
  const partes = normalizado.split('/').filter(Boolean);
  if (!partes.length || partes.some((parte) => parte === '..')) return null;
  return partes.join('/');
}

function pareceZip(nome, bytes) {
  const magic = Buffer.isBuffer(bytes) && bytes.length >= 4
    && bytes[0] === 0x50 && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04)
      || (bytes[2] === 0x05 && bytes[3] === 0x06)
      || (bytes[2] === 0x07 && bytes[3] === 0x08));
  return magic || /\.zip$/i.test(String(nome || ''));
}

function normalizarEnvelopeZip(bytes) {
  const bruto = Buffer.from(bytes || []);
  const assinaturas = [Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from([0x50, 0x4b, 0x05, 0x06])];
  let inicio = -1;
  for (const assinatura of assinaturas) {
    const achado = bruto.indexOf(assinatura);
    if (achado >= 0 && achado <= 4096 && (inicio < 0 || achado < inicio)) inicio = achado;
  }
  if (inicio < 0) return { bytes: bruto, prefixBytesIgnorados: 0 };
  return { bytes: bruto.subarray(inicio), prefixBytesIgnorados: inicio };
}

async function expandirZip(bytes) {
  const normalizado = normalizarEnvelopeZip(bytes);
  let zip;
  try {
    zip = new AdmZip(normalizado.bytes);
  } catch (erro) {
    const falha = new Error(`ZIP_CORROMPIDO:${erro.message}`);
    falha.code = 'ZIP_CORROMPIDO';
    throw falha;
  }
  try {
    let diretorioFallback = null;
    async function lerFallback(nomeEntrada) {
      if (!diretorioFallback) diretorioFallback = await unzipper.Open.buffer(normalizado.bytes);
      const entrada = diretorioFallback.files.find((item) => item.path === nomeEntrada && item.type !== 'Directory');
      if (!entrada) throw new Error('entrada não encontrada no leitor alternativo');
      return Buffer.from(await entrada.buffer());
    }
    const entradas = zip.getEntries()
      .filter((entrada) => !entrada.isDirectory)
      .map((entrada, indice) => ({
        indice,
        nomeOriginal: entrada.entryName,
        caminhoSeguro: caminhoZipSeguro(entrada.entryName),
        tamanhoDeclarado: Number(entrada.header?.size) || 0,
        async lerBytes() {
          try {
            return Buffer.from(entrada.getData());
          } catch (erro) {
            try {
              return await lerFallback(entrada.entryName);
            } catch (fallbackErro) {
              const falha = new Error(`ZIP_ENTRADA_ILEGIVEL:${entrada.entryName}:${erro.message}; fallback:${fallbackErro.message}`);
              falha.code = 'ZIP_ENTRADA_ILEGIVEL';
              throw falha;
            }
          }
        },
      }));
    return { entradas, prefixBytesIgnorados: normalizado.prefixBytesIgnorados };
  } catch (erro) {
    if (erro.code) throw erro;
    const falha = new Error(`ZIP_CORROMPIDO:${erro.message}`);
    falha.code = 'ZIP_CORROMPIDO';
    throw falha;
  }
}

async function lerEntradaZip(bytesPacote, nomeEntrada) {
  const normalizado = normalizarEnvelopeZip(bytesPacote);
  try {
    const zip = new AdmZip(normalizado.bytes);
    const entrada = zip.getEntry(nomeEntrada);
    if (!entrada || entrada.isDirectory) throw new Error('entrada não encontrada');
    return Buffer.from(entrada.getData());
  } catch (erro) {
    try {
      const diretorio = await unzipper.Open.buffer(normalizado.bytes);
      const entrada = diretorio.files.find((item) => item.path === nomeEntrada && item.type !== 'Directory');
      if (!entrada) throw new Error('entrada não encontrada no leitor alternativo');
      return Buffer.from(await entrada.buffer());
    } catch (fallbackErro) {
      const falha = new Error(`ZIP_ENTRADA_ILEGIVEL:${nomeEntrada}:${erro.message}; fallback:${fallbackErro.message}`);
      falha.code = 'ZIP_ENTRADA_ILEGIVEL';
      throw falha;
    }
  }
}

module.exports = {
  caminhoZipSeguro,
  pareceZip,
  normalizarEnvelopeZip,
  expandirZip,
  lerEntradaZip,
};
