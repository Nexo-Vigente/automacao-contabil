/**
 * Markdown → HTML, para o subconjunto que o estudo emite.
 *
 * Não é um parser de Markdown geral e não quer ser: o servidor
 * (`markdown-estudo.js`) e este arquivo são as duas pontas do mesmo formato fechado —
 * título, parágrafo, negrito, itálico, lista, lista numerada, citação, tabela, linha e
 * link. Trazer uma biblioteca de Markdown completa para renderizar sete construções
 * custaria uma dependência nova e todo o resto da gramática dela.
 *
 * Escapa HTML antes de qualquer coisa. O texto vem dos nossos JSONs auditados, não de
 * usuário, mas documento que passa por `dangerouslySetInnerHTML` se escapa por regra,
 * não por confiança na origem.
 *
 * Links de esquema próprio viram `<a data-acao>` e quem trata o clique é o painel:
 *   artigo:127                          abrir outro artigo
 *   tese:CAMADA::CAMINHO::INDICE        carregar a tese daquela linha
 *   lista:CAMADA::CAMINHO::ROTULO       abrir uma lista longa
 */

const ACOES = ['artigo', 'tese', 'lista'];

function escapar(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Negrito, itálico e link — aplicados depois do escape, sobre uma linha só. */
function inline(texto) {
  let s = escapar(texto);

  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (todo, rotulo, alvo) => {
    const esquema = String(alvo).split(':')[0];
    if (ACOES.includes(esquema)) {
      return `<a href="#" data-acao="${escapar(alvo)}">${rotulo}</a>`;
    }
    if (/^https?:\/\//.test(alvo)) {
      return `<a href="${escapar(alvo)}" target="_blank" rel="noreferrer noopener">${rotulo}</a>`;
    }
    return rotulo;
  });

  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  /* `\|` só existe para escapar a barra dentro de célula; fora da tabela é barra mesmo. */
  s = s.replace(/\\\|/g, '|');
  return s;
}

/** Uma linha de tabela `| a | b |` → células, respeitando `\|` escapado. */
function celulas(linha) {
  return linha
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
}

function ehSeparadorDeTabela(linha) {
  return /^\s*\|?[\s:-]*-[\s:|-]*\|?\s*$/.test(linha) && linha.includes('-');
}

export function markdownParaHtml(md) {
  const linhas = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const saida = [];
  let i = 0;

  const fecharParagrafo = (buffer) => {
    if (!buffer.length) return;
    saida.push(`<p>${inline(buffer.join(' '))}</p>`);
    buffer.length = 0;
  };

  const paragrafo = [];

  while (i < linhas.length) {
    const linha = linhas[i];

    if (!linha.trim()) {
      fecharParagrafo(paragrafo);
      i += 1;
      continue;
    }

    /* título */
    const h = /^(#{1,6})\s+(.*)$/.exec(linha);
    if (h) {
      fecharParagrafo(paragrafo);
      const n = h[1].length;
      saida.push(`<h${n}>${inline(h[2])}</h${n}>`);
      i += 1;
      continue;
    }

    /* linha horizontal */
    if (/^\s*---+\s*$/.test(linha)) {
      fecharParagrafo(paragrafo);
      saida.push('<hr />');
      i += 1;
      continue;
    }

    /* tabela: cabeçalho + separador + corpo */
    if (linha.trim().startsWith('|') && ehSeparadorDeTabela(linhas[i + 1] || '')) {
      fecharParagrafo(paragrafo);
      const cab = celulas(linha);
      i += 2;
      const corpo = [];
      while (i < linhas.length && linhas[i].trim().startsWith('|')) {
        corpo.push(celulas(linhas[i]));
        i += 1;
      }
      const th = cab.map((c) => `<th>${inline(c)}</th>`).join('');
      const tr = corpo.map((l) => `<tr>${l.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
      saida.push(`<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`);
      continue;
    }

    /* citação */
    if (/^\s*>\s?/.test(linha)) {
      fecharParagrafo(paragrafo);
      const bloco = [];
      while (i < linhas.length && /^\s*>\s?/.test(linhas[i])) {
        bloco.push(linhas[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      saida.push(`<blockquote>${inline(bloco.join(' '))}</blockquote>`);
      continue;
    }

    /* lista numerada */
    if (/^\s*\d+\.\s+/.test(linha)) {
      fecharParagrafo(paragrafo);
      const itens = [];
      while (i < linhas.length && /^\s*\d+\.\s+/.test(linhas[i])) {
        itens.push(linhas[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      saida.push(`<ol>${itens.map((x) => `<li>${inline(x)}</li>`).join('')}</ol>`);
      continue;
    }

    /* lista */
    if (/^\s*[-*]\s+/.test(linha)) {
      fecharParagrafo(paragrafo);
      const itens = [];
      while (i < linhas.length && /^\s*[-*]\s+/.test(linhas[i])) {
        itens.push(linhas[i].replace(/^\s*[-*]\s+/, ''));
        i += 1;
      }
      saida.push(`<ul>${itens.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`);
      continue;
    }

    paragrafo.push(linha.trim());
    i += 1;
  }

  fecharParagrafo(paragrafo);
  return saida.join('\n');
}
