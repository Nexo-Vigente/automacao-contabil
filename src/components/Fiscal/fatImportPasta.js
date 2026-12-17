/**
 * Seleção de pasta (File System Access API no Chromium; fallback webkitdirectory).
 */
import {
  ehNomeCompactadoFiscalCandidato,
  ehNomeXmlPermitido,
  FAT_IMPORT_MAX_BYTES,
} from '@/components/Fiscal/fatImportSeguranca';

export function suporteDirectoryPicker() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

/**
 * @param {File} file
 * @param {string} relativePath
 */
function comCaminhoRelativo(file, relativePath) {
  try {
    Object.defineProperty(file, 'webkitRelativePath', {
      value: relativePath,
      configurable: true,
    });
  } catch {
    /* ignore */
  }
  return file;
}

/**
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} prefix
 * @param {File[]} out
 * @param {string} rootName
 * @param {(n: number) => void} [onProgress]
 */
async function walkDirectoryHandle(dirHandle, prefix, out, rootName, onProgress) {
  for await (const [name, handle] of dirHandle.entries()) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      await walkDirectoryHandle(handle, rel, out, rootName, onProgress);
      continue;
    }
    if (handle.kind !== 'file') continue;
    if (!ehNomeXmlPermitido(name) && !ehNomeCompactadoFiscalCandidato(name)) continue;
    const file = await handle.getFile();
    if (ehNomeXmlPermitido(name) && typeof file.size === 'number' && file.size > FAT_IMPORT_MAX_BYTES) continue;
    out.push(comCaminhoRelativo(file, `${rootName}/${rel}`));
    if (onProgress && out.length % 25 === 0) onProgress(out.length);
  }
}

/**
 * @param {{ onProgress?: (n: number) => void }} [opts]
 * @returns {Promise<{ files: File[], nomePasta: string }>}
 */
export async function escolherPastaXmlViaPicker(opts = {}) {
  const handle = await window.showDirectoryPicker({ mode: 'read' });
  const nomePasta = handle.name || 'pasta';
  const files = [];
  await walkDirectoryHandle(handle, '', files, nomePasta, opts.onProgress);
  if (opts.onProgress) opts.onProgress(files.length);
  return { files, nomePasta };
}

/**
 * @param {File[]} files
 */
export function resumoPastaSelecionada(files) {
  const lista = Array.from(files || []);
  const bytes = lista.reduce((s, f) => s + (Number(f.size) || 0), 0);
  const mb = bytes / (1024 * 1024);
  return {
    qtd: lista.length,
    bytes,
    mbLabel: mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`,
  };
}

export const FAT_IMPORT_MAX_MB_LABEL = `${Math.round(FAT_IMPORT_MAX_BYTES / (1024 * 1024))} MB`;
