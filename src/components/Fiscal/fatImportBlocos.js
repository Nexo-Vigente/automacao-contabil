/**
 * Particiona XML da pasta em blocos de análise/gravação (UX + performance).
 * Dentro de cada bloco, o confirm-import ainda usa fatImportLotes (anti-413).
 */

import { resumoPastaSelecionada } from './fatImportPasta';

/** Aviso “pasta grande” — acima disso força blocos. */
export const FAT_PASTA_GRANDE_XML = 500;
export const FAT_PASTA_GRANDE_BYTES = 100 * 1024 * 1024;

/**
 * Tamanho de cada bloco de análise/preview.
 * 500: bom p/ NFC-e/SAT. Acima disso o preview fica pesado; o save já parte em lotes.
 */
export const FAT_BLOCO_XML = 500;

/** Soft: mensagem extra na UI. */
export const FAT_PASTA_AVISO_MUITOS = 8000;

/** Risco de travar o navegador — avisa NO INÍCIO e exige confirmação antes de analisar. */
export const FAT_PASTA_RISCO_XML = 200;
export const FAT_PASTA_RISCO_BYTES = 40 * 1024 * 1024;

/** Volume crítico (comércio com cupom / ano) — aviso vermelho + confirmação obrigatória. */
export const FAT_PASTA_CRITICO_XML = 400;
export const FAT_PASTA_CRITICO_BYTES = 80 * 1024 * 1024;

/** Contagem regressiva (s) no modo automático da pasta — analisar / salvar / próximo bloco. */
export const FAT_PASTA_AUTO_SEGS = 15;

export const LS_FAT_PASTA_AUTO = 'fat_import_pasta_auto';

/**
 * Competência AAAAMM a partir do caminho (espelho leve do backend nfseXmlParse).
 * Ex.: `…/2026/01/…xml`, `2026-01`, `202601`.
 * Pasta só mês (`02/…`, `02_NFSE_…`) usa `opts.anoHint` / `mesHint`.
 * @param {string} arquivo
 * @param {{ anoHint?: string|number, mesHint?: string|number }} [opts]
 * @returns {string|null}
 */
export function competenciaFromPathArquivo(arquivo, opts = {}) {
  const s = String(arquivo || '').replace(/\\/g, '/');
  const m1 = s.match(/(?:^|\/)(20\d{2})\/(\d{1,2})(?:\/|$)/);
  if (m1) {
    const mm = String(parseInt(m1[2], 10)).padStart(2, '0');
    if (mm >= '01' && mm <= '12') return `${m1[1]}${mm}`;
  }
  const m2 = s.match(/(?:^|\/)(20\d{2})-(\d{2})(?:\/|$)/);
  if (m2 && m2[2] >= '01' && m2[2] <= '12') return `${m2[1]}${m2[2]}`;
  const m3 = s.match(/(?:^|\/)(20\d{2})(0[1-9]|1[0-2])(?:\/|$)/);
  if (m3) return `${m3[1]}${m3[2]}`;
  for (const segmento of s.split('/')) {
    const m4 = segmento.match(/(?:^|[^0-9])(0[1-9]|1[0-2])-(20\d{2})(?:$|[^0-9])/);
    if (m4) return `${m4[2]}${m4[1]}`;
  }

  const anoHint = String(opts.anoHint || '').replace(/\D/g, '').slice(0, 4);
  if (anoHint.length === 4 && /^20\d{2}$/.test(anoHint)) {
    const mFolder = s.match(/(?:^|\/)(0?[1-9]|1[0-2])(?:\/|$)/);
    if (mFolder) {
      const mm = String(parseInt(mFolder[1], 10)).padStart(2, '0');
      return `${anoHint}${mm}`;
    }
    const base = s.split('/').filter(Boolean).pop() || '';
    const mPref = base.match(/^(0?[1-9]|1[0-2])[_-]/);
    if (mPref) {
      const mm = String(parseInt(mPref[1], 10)).padStart(2, '0');
      return `${anoHint}${mm}`;
    }
    const mesRaw = String(opts.mesHint || '').replace(/\D/g, '');
    if (mesRaw) {
      const mm = String(parseInt(mesRaw, 10)).padStart(2, '0');
      if (mm >= '01' && mm <= '12') return `${anoHint}${mm}`;
    }
  }
  return null;
}

/**
 * Ano a usar quando a pasta só tem mês (`02`), sem `2026/02` no path.
 * Prioridade: competência já no path → filtro Ano do painel → nome da pasta se for ano → ano atual.
 * @param {{ competenciasPath?: string[], anoFiltro?: string, nomePasta?: string }} opts
 * @returns {string} AAA A
 */
export function resolverAnoHintPasta({ competenciasPath, anoFiltro, nomePasta } = {}) {
  const fromPath = Array.isArray(competenciasPath) && competenciasPath[0]
    ? String(competenciasPath[0]).replace(/\D/g, '').slice(0, 4)
    : '';
  if (/^20\d{2}$/.test(fromPath)) return fromPath;
  const filtro = String(anoFiltro || '').replace(/\D/g, '');
  if (/^20\d{2}$/.test(filtro)) return filtro;
  const np = String(nomePasta || '').trim();
  if (/^20\d{2}$/.test(np)) return np;
  return String(new Date().getFullYear());
}

/** Mês 01–12 se o nome da pasta for só o mês (ex. `02`). */
export function resolverMesHintPasta(nomePasta) {
  const raw = String(nomePasta || '').replace(/\D/g, '');
  if (!raw || raw.length > 2) return null;
  const mm = String(parseInt(raw, 10)).padStart(2, '0');
  return mm >= '01' && mm <= '12' ? mm : null;
}

/**
 * Varre caminhos dos XML e lista competências distintas no path.
 * @param {Array<File|{ name?: string, webkitRelativePath?: string }>} files
 * @returns {{ competencias: string[], multiMes: boolean, qtdMeses: number }}
 */
export function detectarCompetenciasPasta(files) {
  const set = new Set();
  for (const f of files || []) {
    const path = f?.webkitRelativePath || f?.name || '';
    const comp = competenciaFromPathArquivo(path);
    if (comp) set.add(comp);
  }
  const competencias = Array.from(set).sort();
  const qtdMeses = competencias.length;
  return {
    competencias,
    multiMes: qtdMeses > 1,
    qtdMeses,
  };
}

/**
 * @param {{
 *   totalArquivos: number,
 *   bytes: number,
 *   blocos?: number,
 *   multiMes?: boolean,
 *   qtdMeses?: number,
 * }} opts
 * @returns {{ nivel: 'ok'|'alto'|'critico', titulo: string, texto: string }}
 */
export function avaliarRiscoPastaBrowser({
  totalArquivos,
  bytes,
  blocos = 1,
  multiMes = false,
  qtdMeses = 0,
}) {
  const n = Number(totalArquivos) || 0;
  const b = Number(bytes) || 0;
  const mb = (b / (1024 * 1024)).toFixed(0);
  const meta =
    `${n.toLocaleString('pt-BR')} XML · ${mb} MB`
    + (blocos > 1 ? ` · ${blocos} blocos` : '');

  if (n >= FAT_PASTA_CRITICO_XML || b >= FAT_PASTA_CRITICO_BYTES || blocos > 3) {
    if (multiMes) {
      return {
        nivel: 'critico',
        titulo: 'Pasta com vários meses — grande demais para o navegador',
        texto:
          `${meta}. Detectamos ${qtdMeses} competências no caminho `
          + `(ex. 2025/01, 2025/02…). Isso costuma derrubar a tela no meio do import `
          + `(mesmo em blocos de ${FAT_BLOCO_XML}). Cancele e escolha a pasta de `
          + 'UM MÊS por vez. Se insistir, marque que entendeu o risco antes de começar.',
      };
    }
    return {
      nivel: 'critico',
      titulo: 'Pasta grande demais para o navegador',
      texto:
        `${meta}. Volume alto`
        + (qtdMeses === 1 ? ' neste mês' : '')
        + ' — comum em comércio com NFC-e/SAT. A pasta inteira fica na memória do navegador '
        + `e pode travar (mesmo em blocos de ${FAT_BLOCO_XML}). `
        + 'Marque que entendeu o risco antes de começar.',
    };
  }

  if (n >= FAT_PASTA_RISCO_XML || b >= FAT_PASTA_RISCO_BYTES || blocos > 1) {
    if (multiMes) {
      return {
        nivel: 'alto',
        titulo: 'Atenção — vários meses na mesma pasta',
        texto:
          `${meta}. Há ${qtdMeses} competências no caminho. `
          + 'Preferível importar um mês por vez. A pasta inteira fica na memória do navegador '
          + 'desde o início. Marque que entendeu antes de começar.',
      };
    }
    return {
      nivel: 'alto',
      titulo: 'Atenção — risco de travar a tela',
      texto:
        `${meta}. Volume alto`
        + (qtdMeses === 1 ? ' neste mês' : '')
        + ' (comum com cupom NFC-e/SAT). A pasta inteira fica na memória do navegador '
        + 'desde o início. Marque que entendeu antes de começar.',
    };
  }

  return { nivel: 'ok', titulo: '', texto: '' };
}

/**
 * @param {File[]} files
 * @returns {{
 *   grande: boolean,
 *   blocos: File[][],
 *   totalArquivos: number,
 *   mbLabel: string,
 *   bytes: number,
 *   motivoGrande: string | null,
 *   risco: ReturnType<typeof avaliarRiscoPastaBrowser>,
 *   multiMes: boolean,
 *   qtdMeses: number,
 *   competenciasPath: string[],
 * }}
 */
export function montarBlocosPasta(files, { formato = 'xml' } = {}) {
  const lista = Array.from(files || []);
  const resumo = resumoPastaSelecionada(lista);
  const { competencias, multiMes, qtdMeses } = detectarCompetenciasPasta(lista);
  const porQtd = lista.length > FAT_PASTA_GRANDE_XML;
  const porBytes = resumo.bytes > FAT_PASTA_GRANDE_BYTES;
  const grande = porQtd || porBytes || lista.length > FAT_BLOCO_XML;
  let motivoGrande = null;
  if (grande) {
    const partes = [];
    if (lista.length > FAT_BLOCO_XML) {
      partes.push(`${lista.length.toLocaleString('pt-BR')} arquivos`);
    } else if (porQtd) {
      partes.push(`${lista.length.toLocaleString('pt-BR')} arquivos`);
    }
    if (porBytes) partes.push(resumo.mbLabel);
    motivoGrande = partes.join(' · ') || null;
  }

  const blocos = [];
  if (!lista.length) {
    return {
      grande: false,
      blocos: [],
      totalArquivos: 0,
      mbLabel: resumo.mbLabel,
      bytes: resumo.bytes,
      motivoGrande: null,
      risco: avaliarRiscoPastaBrowser({ totalArquivos: 0, bytes: 0, blocos: 0 }),
      multiMes: false,
      qtdMeses: 0,
      competenciasPath: [],
    };
  }
  // Mesmo agrupamento para XML e TXT/CSV; metadados dos envelopes ficam por arquivo.
  if (lista.length <= FAT_BLOCO_XML) {
    blocos.push(lista);
  } else {
    for (let i = 0; i < lista.length; i += FAT_BLOCO_XML) {
      blocos.push(lista.slice(i, i + FAT_BLOCO_XML));
    }
  }

  const risco = avaliarRiscoPastaBrowser({
    totalArquivos: lista.length,
    bytes: resumo.bytes,
    blocos: blocos.length,
    multiMes,
    qtdMeses,
  });

  return {
    grande: grande || blocos.length > 1,
    blocos,
    totalArquivos: lista.length,
    mbLabel: resumo.mbLabel,
    bytes: resumo.bytes,
    motivoGrande,
    risco,
    multiMes,
    qtdMeses,
    competenciasPath: competencias,
  };
}

/**
 * @param {{ indice: number, blocos: File[][] }} sessao
 */
export function rotuloBloco(sessao) {
  if (!sessao?.blocos?.length) return '';
  const total = sessao.blocos.length;
  if (total <= 1) return '';
  return `Bloco ${sessao.indice + 1} de ${total}`;
}
