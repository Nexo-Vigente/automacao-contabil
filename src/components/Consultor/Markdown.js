/**
 * Markdown — renderizador leve (sem biblioteca externa).
 *
 * O quê: transforma o texto markdown da resposta do Consultor em JSX bonito.
 * Por quê: o cérebro não tem lib de markdown; um render enxuto evita dependência nova.
 * Como usar: <Markdown texto={resposta} onCitarLei={fn} />.
 *
 * Suporta: títulos (#, ##, ###), negrito (**), itálico (*), código (` e ```),
 * listas (- e 1.), citação (>), tabela (| | |) com ou sem separador GFM (---),
 * linha (---) e parágrafos. Ver LOOP_AGENTICO.md § Markdown UI.
 *
 * Citações de lei/artigo: se `onCitarLei` for passado, "LC 123" e "art. 18" no texto
 * viram CHIPS clicáveis (detecção por regex no texto livre,
 * sem formato estruturado da IA). Clicar chama onCitarLei({ leiHint, artigo }).
 */

import { IconeIrPara } from './icones';

let _id = 0;
const key = () => `md-${_id++}`;

// Norma (LC 123, EC 132) e artigo (art. 18, art. 17-A) — detecção por regex.
const LEI_CIT_REGEX = /\b(LC|Lei Complementar|EC|Emenda Constitucional)\s*n?[º°o.]*\s*(\d{1,3})(?:\.\d{3})?(?:\/\d{4})?/gi;
const ART_CIT_REGEX = /\bart(?:igos?|s)?\.?\s*(\d+)(?:[º°o])?(?:-([A-Za-z]))?\b/gi;
// Número enumerado logo após um artigo: "art. 14 e 15", "14, 15", "14 a 18" → cada número
// também vira chip (herda a lei do artigo anterior). Sem flag g (é testado com ^).
const NUM_ENUM_REGEX = /^((?:\s*[,;]\s*)|(?:\s+(?:e|a)\s+))(\d+)(?:[º°o])?(?:-([A-Za-z]))?\b/i;

/** Normaliza o tipo citado (LC/EC) pra casar com a lei certa e não apontar errado. */
function tipoCitacao(raw) {
  const t = String(raw || '').toLowerCase();
  if (t.startsWith('lc') || t.includes('complementar')) return 'LC';
  if (t.startsWith('ec') || t.includes('emenda')) return 'EC';
  return String(raw || '').toUpperCase();
}

/**
 * Quebra uma string de texto comum em segmentos, virando chips clicáveis as citações.
 * @param {string} s - trecho de texto puro (já sem negrito/itálico/link).
 * @param {object} opts - { onCitarLei(fn), citCtx } — citCtx.lastLei liga o "art." à última lei vista.
 * @returns {Array} mistura de strings e <button> (chips).
 */
function processCitacoes(s, opts) {
  if (typeof s !== 'string' || !opts || typeof opts.onCitarLei !== 'function') return [s];
  const ctx = opts.citCtx || (opts.citCtx = { lastLei: null });
  const matches = [];
  let m;
  LEI_CIT_REGEX.lastIndex = 0;
  while ((m = LEI_CIT_REGEX.exec(s)) !== null) {
    matches.push({ i: m.index, len: m[0].length, text: m[0], tipo: 'lei', num: m[2], tipoLei: tipoCitacao(m[1]) });
  }
  ART_CIT_REGEX.lastIndex = 0;
  while ((m = ART_CIT_REGEX.exec(s)) !== null) {
    const suf = m[2] ? `-${m[2].toUpperCase()}` : '';
    matches.push({ i: m.index, len: m[0].length, text: m[0], tipo: 'art', artigo: `art-${m[1]}${suf}` });
    // enumeração após o artigo ("e 15", ", 16-A", "a 18") → cada número vira chip também
    let pos = m.index + m[0].length;
    let tail;
    while ((tail = NUM_ENUM_REGEX.exec(s.slice(pos))) !== null) {
      const conector = tail[1];                       // " e " | ", " | " a "
      const numTxt = tail[0].slice(conector.length);  // "15" | "16-A"
      const sufT = tail[3] ? `-${tail[3].toUpperCase()}` : '';
      matches.push({ i: pos + conector.length, len: numTxt.length, text: numTxt, tipo: 'art', artigo: `art-${tail[2]}${sufT}` });
      pos += conector.length + numTxt.length;          // o conector fica como texto comum
    }
    ART_CIT_REGEX.lastIndex = pos;                     // continua após a enumeração inteira
  }
  if (matches.length === 0) return [s];
  matches.sort((a, b) => a.i - b.i || b.len - a.len);

  const out = [];
  let last = 0;
  for (const mt of matches) {
    if (mt.i < last) continue; // evita sobreposição (lei x art)
    if (mt.i > last) out.push(s.slice(last, mt.i));
    if (mt.tipo === 'lei') {
      ctx.lastLei = { num: mt.num, tipo: mt.tipoLei };
      const { num, tipoLei } = mt;
      out.push(
        <button key={key()} type="button" className="md-lei-cit" title={`Abrir ${mt.text} no painel de leis`} onClick={() => opts.onCitarLei({ tipo: tipoLei, leiHint: num, artigo: null })}>
          {mt.text}<IconeIrPara size={11} />
        </button>
      );
    } else {
      const leiHint = ctx.lastLei?.num || null;
      const tipo = ctx.lastLei?.tipo || null;
      const { artigo } = mt;
      out.push(
        <button key={key()} type="button" className="md-lei-cit md-lei-cit--art" title={`Abrir ${mt.text} no painel de leis`} onClick={() => opts.onCitarLei({ tipo, leiHint, artigo })}>
          {mt.text}<IconeIrPara size={11} />
        </button>
      );
    }
    last = mt.i + mt.len;
  }
  if (last < s.length) out.push(s.slice(last));
  return out.length ? out : [s];
}

/** Aplica formatação inline (negrito, itálico, código, links) + chips de lei a um texto. */
function inline(texto, opts) {
  const partes = [];
  // texto comum entre os tokens → ainda passa pelas citações (chips)
  const comum = (str) => { for (const seg of processCitacoes(str, opts)) partes.push(seg); };
  // Quebra por **negrito**, *itálico*, `código`, [texto](url) e URLs cruas (http...).
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]+)/g;
  let ultimo = 0;
  let m;
  while ((m = regex.exec(texto)) !== null) {
    if (m.index > ultimo) comum(texto.slice(ultimo, m.index));
    let t = m[0];
    if (t.startsWith('**')) {
      partes.push(<strong key={key()}>{t.slice(2, -2)}</strong>);
    } else if (t.startsWith('`')) {
      partes.push(<code key={key()} className="md-code-inline">{t.slice(1, -1)}</code>);
    } else if (t.startsWith('[')) {
      // link markdown [texto](url)
      const mm = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      partes.push(<a key={key()} className="md-link" href={mm[2]} target="_blank" rel="noopener noreferrer">{mm[1]}</a>);
    } else if (t.startsWith('http')) {
      // URL crua → link clicável (tira pontuação final que não é da URL)
      let cauda = '';
      const mt = t.match(/[.,;:)]+$/);
      if (mt) { cauda = mt[0]; t = t.slice(0, -cauda.length); }
      partes.push(<a key={key()} className="md-link" href={t} target="_blank" rel="noopener noreferrer">{t}</a>);
      if (cauda) comum(cauda);
    } else {
      partes.push(<em key={key()}>{t.slice(1, -1)}</em>);
    }
    ultimo = m.index + m[0].length;
  }
  if (ultimo < texto.length) comum(texto.slice(ultimo));
  return partes;
}

/** Renderiza uma linha de tabela (array de células) como <td>/<th>. */
function celulas(linha, Tag, opts) {
  return linha
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => <Tag key={key()}>{inline(c.trim(), opts)}</Tag>);
}

/** Normaliza linha que a IA misturou com marcador de lista (• - *). */
function normalizarLinhaTabela(linha) {
  return String(linha || '')
    .trim()
    .replace(/^[•·]\s*/, '')
    .replace(/^\s*[-*]\s+/, '');
}

/** Linha com 2+ colunas separadas por | (ignora separador GFM ---). */
function parseLinhaTabela(linha) {
  const t = normalizarLinhaTabela(linha);
  if (!t.includes('|')) return null;
  if (/^\|?[\s:|-]+\|/.test(t) && /-{2,}/.test(t)) return null;
  const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  if (cells.length < 2 || cells.every((c) => !c)) return null;
  return t;
}

function renderTabela(cabecalho, corpo, opts) {
  return (
    <div key={key()} className="md-tabela-wrap">
      <table className="md-tabela">
        <thead><tr>{celulas(cabecalho, 'th', opts)}</tr></thead>
        <tbody>{corpo.map((l) => {
          const destaque = /\[\[.*?\]\]/.test(l);
          const limpa = l.replace(/\[\[(.*?)\]\]/g, '$1');
          return <tr key={key()} className={destaque ? 'md-tabela__destaque' : undefined}>{celulas(limpa, 'td', opts)}</tr>;
        })}</tbody>
      </table>
    </div>
  );
}

/** Tabela GFM com linha separadora |---|---| na linha seguinte. */
function ehSeparadorTabela(linha) {
  return /^\s*\|?[\s:-]+\|/.test(linha) && /-{2,}/.test(linha);
}

/** Tabela sem separador: 2+ linhas consecutivas com | (erro comum da IA). */
function coletarTabelaSemSeparador(linhas, inicio) {
  const rows = [];
  let j = inicio;
  while (j < linhas.length) {
    const parsed = parseLinhaTabela(linhas[j]);
    if (!parsed) break;
    rows.push(parsed);
    j += 1;
  }
  return rows.length >= 2 ? { rows, fim: j } : null;
}

export default function Markdown({ texto, onCitarLei }) {
  // contexto das citações compartilhado em toda a mensagem (liga "art." à última lei vista)
  const opts = { onCitarLei, citCtx: { lastLei: null } };
  const linhas = String(texto || '').split('\n');
  const blocos = [];
  let i = 0;

  while (i < linhas.length) {
    const linha = linhas[i];

    // Bloco de código ``` ```
    if (linha.trim().startsWith('```')) {
      const buffer = [];
      i++;
      while (i < linhas.length && !linhas[i].trim().startsWith('```')) {
        buffer.push(linhas[i]); i++;
      }
      i++; // pula o ``` final
      blocos.push(<pre key={key()} className="md-code-bloco"><code>{buffer.join('\n')}</code></pre>);
      continue;
    }

    // Linha vazia → ignora (separa blocos)
    if (linha.trim() === '') { i++; continue; }

    // Linha horizontal ---
    if (/^---+$/.test(linha.trim())) { blocos.push(<hr key={key()} className="md-hr" />); i++; continue; }

    // Título
    const tit = linha.match(/^(#{1,3})\s+(.*)$/);
    if (tit) {
      const Tag = `h${tit[1].length + 1}`; // # → h2, ## → h3, ### → h4 (h1 fica pro cabeçalho da página)
      blocos.push(<Tag key={key()} className="md-titulo">{inline(tit[2], opts)}</Tag>);
      i++; continue;
    }

    // Citação >
    if (linha.startsWith('>')) {
      const buffer = [];
      while (i < linhas.length && linhas[i].startsWith('>')) {
        buffer.push(linhas[i].replace(/^>\s?/, '')); i++;
      }
      blocos.push(<blockquote key={key()} className="md-citacao">{inline(buffer.join(' '), opts)}</blockquote>);
      continue;
    }

    // Tabela | a | b | — GFM com |---|---| OU bloco consecutivo sem separador (IA omite muito)
    if (linha.includes('|') && i + 1 < linhas.length && ehSeparadorTabela(linhas[i + 1])) {
      const cabecalho = normalizarLinhaTabela(linha);
      i += 2;
      const corpo = [];
      while (i < linhas.length && linhas[i].includes('|') && linhas[i].trim() !== '') {
        const row = parseLinhaTabela(linhas[i]);
        if (!row) break;
        corpo.push(row);
        i += 1;
      }
      blocos.push(renderTabela(cabecalho, corpo, opts));
      continue;
    }

    const tabelaSimples = coletarTabelaSemSeparador(linhas, i);
    if (tabelaSimples) {
      const [cabecalho, ...corpo] = tabelaSimples.rows;
      blocos.push(renderTabela(cabecalho, corpo, opts));
      i = tabelaSimples.fim;
      continue;
    }

    // Lista não-ordenada
    if (/^\s*[-*]\s+/.test(linha)) {
      const itens = [];
      while (i < linhas.length && /^\s*[-*]\s+/.test(linhas[i])) {
        itens.push(linhas[i].replace(/^\s*[-*]\s+/, '')); i++;
      }
      blocos.push(<ul key={key()} className="md-lista">{itens.map((t) => <li key={key()}>{inline(t, opts)}</li>)}</ul>);
      continue;
    }

    // Lista ordenada
    if (/^\s*\d+\.\s+/.test(linha)) {
      const itens = [];
      while (i < linhas.length && /^\s*\d+\.\s+/.test(linhas[i])) {
        itens.push(linhas[i].replace(/^\s*\d+\.\s+/, '')); i++;
      }
      blocos.push(<ol key={key()} className="md-lista">{itens.map((t) => <li key={key()}>{inline(t, opts)}</li>)}</ol>);
      continue;
    }

    // Parágrafo (junta linhas seguidas até a vazia)
    const buffer = [linha];
    i++;
    while (i < linhas.length && linhas[i].trim() !== '' && !/^(#{1,3}\s|>|\s*[-*]\s|\s*\d+\.\s|```)/.test(linhas[i]) && !linhas[i].includes('|')) {
      buffer.push(linhas[i]); i++;
    }
    blocos.push(<p key={key()} className="md-paragrafo">{inline(buffer.join(' '), opts)}</p>);
  }

  return <div className="md">{blocos}</div>;
}
