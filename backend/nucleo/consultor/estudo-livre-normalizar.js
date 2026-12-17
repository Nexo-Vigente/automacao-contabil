/**
 * Normaliza e valida o JSON do estudo livre (gerar_estudo).
 * Aceita aliases em PT/EN para flexibilidade do modelo.
 */

const MAX_SECOES = 40;
const MAX_PARAGRAFOS = 30;
const MAX_LISTA = 50;
const MAX_LINHAS_TABELA = 80;
const MAX_COLS = 12;
const MAX_CHARS = 120000;

function truncar(s, max = 8000) {
  const t = String(s || '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function normalizarTabela(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cab = raw.cabecalhos || raw.columns || raw.cols || raw.header || [];
  const linhas = raw.linhas || raw.rows || raw.dados || [];
  if (!Array.isArray(cab) || cab.length === 0) return null;
  if (!Array.isArray(linhas) || linhas.length === 0) return null;
  const cabecalhos = cab.slice(0, MAX_COLS).map((c) => truncar(c, 120));
  const rows = linhas.slice(0, MAX_LINHAS_TABELA).map((row) => {
    const arr = Array.isArray(row) ? row : Object.values(row || {});
    return cabecalhos.map((_, i) => truncar(arr[i] != null ? arr[i] : '', 500));
  });
  return { cabecalhos, linhas: rows };
}

function normalizarSecao(raw, idx) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const titulo = truncar(s.titulo || s.title || s.nome || `Secao ${idx + 1}`, 200);
  const paragrafos = (s.paragrafos || s.paragraphs || s.texto || s.textos || [])
    .flat()
    .filter(Boolean)
    .slice(0, MAX_PARAGRAFOS)
    .map((p) => truncar(p, 4000));
  if (s.texto && typeof s.texto === 'string' && !paragrafos.length) {
    paragrafos.push(truncar(s.texto, 4000));
  }
  const lista = (s.lista || s.lista_itens || s.itens || s.items || s.bullets || [])
    .filter(Boolean)
    .slice(0, MAX_LISTA)
    .map((i) => truncar(i, 800));
  const destaque = s.destaque || s.alerta || s.nota || null;
  const tabela = normalizarTabela(s.tabela || s.table);
  return { titulo, paragrafos, lista, destaque: destaque ? truncar(destaque, 2000) : null, tabela };
}

function normalizarEstudo(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const titulo = truncar(raw.titulo || raw.title, 200).trim();
  if (!titulo) throw new Error('Informe titulo do estudo.');

  let secoesRaw = raw.secoes || raw.sections || raw.conteudo || [];
  if (!Array.isArray(secoesRaw)) secoesRaw = [];
  if (secoesRaw.length === 0 && raw.markdown) {
    secoesRaw = [{ titulo: 'Conteudo', paragrafos: [String(raw.markdown)] }];
  }
  if (secoesRaw.length === 0) {
    throw new Error('Informe ao menos uma secao (secoes) com o conteudo do estudo.');
  }
  if (secoesRaw.length > MAX_SECOES) {
    throw new Error(`Maximo ${MAX_SECOES} secoes por estudo.`);
  }

  const secoes = secoesRaw.map((s, i) => normalizarSecao(s, i));
  const temConteudo = secoes.some(
    (s) => s.paragrafos.length || s.lista.length || s.tabela || s.destaque,
  );
  if (!temConteudo) throw new Error('Seções vazias — inclua parágrafos, lista ou tabela.');

  const payload = JSON.stringify(raw);
  if (payload.length > MAX_CHARS) throw new Error('Estudo grande demais — resuma antes de gerar o PDF.');

  const refs = (raw.referencias || raw.fontes || raw.references || [])
    .filter(Boolean)
    .slice(0, 30)
    .map((r) => truncar(r, 400));

  return {
    titulo,
    subtitulo: raw.subtitulo || raw.subtitle ? truncar(raw.subtitulo || raw.subtitle, 300) : null,
    empresa: raw.empresa || raw.cliente ? truncar(raw.empresa || raw.cliente, 200) : null,
    resumo: raw.resumo || raw.summary ? truncar(raw.resumo || raw.summary, 2500) : null,
    secoes,
    conclusao: raw.conclusao || raw.conclusion ? truncar(raw.conclusao || raw.conclusion, 4000) : null,
    referencias: refs,
    aviso: raw.aviso || raw.disclaimer ? truncar(raw.aviso || raw.disclaimer, 1500) : null,
  };
}

function slugArquivo(titulo) {
  return String(titulo || 'estudo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50)
    .toLowerCase() || 'estudo';
}

/**
 * Monta payload minimo de gerar_estudo a partir do texto que a IA ja escreveu.
 * Fallback quando modelos baratos (ex.: gpt-5-nano) nao chamam a tool.
 */
function estudoFromTextoResposta(texto, pergunta) {
  const t = String(texto || '')
    .trim()
    .replace(/^\[Sistema:[^\]]+\]\s*/gim, '')
    .trim();
  if (!t) throw new Error('Sem texto para montar o estudo.');

  const titulo = truncar(
    String(pergunta || '')
      .replace(/\b(gere?|exporte?|monte?|fa[cç]a|pdf|planilha|excel|xlsx|desse|deste|desta)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Estudo do Consultor',
    200,
  );

  const porH2 = t.split(/\n##\s+/).map((x) => x.trim()).filter(Boolean);
  let secoesRaw;
  if (porH2.length > 1) {
    secoesRaw = porH2.map((bloco, i) => {
      const linhas = bloco.split('\n');
      const tit = truncar(linhas[0].replace(/^#+\s*/, ''), 200);
      const corpo = linhas.slice(1).join('\n');
      return {
        titulo: tit || `Secao ${i + 1}`,
        paragrafos: corpo.split(/\n\n+/).map((p) => p.trim()).filter((p) => p.length > 8).slice(0, MAX_PARAGRAFOS),
      };
    });
  } else {
    const paragrafos = t.split(/\n\n+/).map((p) => p.trim()).filter((p) => p.length > 8).slice(0, MAX_PARAGRAFOS);
    secoesRaw = [{ titulo: 'Analise', paragrafos }];
  }

  return normalizarEstudo({ titulo, secoes: secoesRaw });
}

module.exports = {
  normalizarEstudo, slugArquivo, normalizarTabela, normalizarSecao, estudoFromTextoResposta,
};
