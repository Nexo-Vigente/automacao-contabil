/**
 * Notícias do ramo contábil/tributário — coleta dos sites oficiais (gov.br) e guarda no banco.
 * Jornal interno: o usuário atualiza, lê estilizado e mantém o histórico.
 * IA de resumo fica para depois (coluna resumo_ia já existe).
 */
const cheerio = require('cheerio');
const { poolReferencia: pool } = require('../config/database'); // banco compartilhado (referência)
const logger = require('../utils/logger');
const telegram = require('./telegram.service');

const LOG = '[NOTICIAS]';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 15000; // teto por requisição externa — evita travar o "Buscando…" para sempre

/** O listing do gov.br entrega miniaturas; o jornal usa o arquivo original. */
function normalizarImagemUrl(url) {
  if (!url) return null;
  return String(url).replace(/\/@@images\/image\/(mini|thumb|preview|small|large)$/i, '');
}

/** fetch com timeout (AbortController). Fonte lenta/pendurada não segura a coleta inteira. */
async function fetchComTimeout(url, opts = {}, ms = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Fontes gov.br (mesmo template Plone). Plugável: é só adicionar aqui. */
const FONTES = [
  { id: 'receita', nome: 'Receita Federal', url: 'https://www.gov.br/receitafederal/pt-br/assuntos/noticias' },
  { id: 'fazenda', nome: 'Ministério da Fazenda', url: 'https://www.gov.br/fazenda/pt-br/assuntos/noticias' },
];

/**
 * Fonte dedicada do Simples Nacional: portal oficial do CGSN (Receita).
 * É a página que o dono de escritório espera na aba "Simples" — notícias de
 * Simples/MEI/CGSN direto da fonte, numa única requisição (sem fetch por item).
 */
const SIMPLES_NACIONAL = {
  id: 'simples-cgsn',
  nome: 'Simples Nacional (CGSN)',
  url: 'https://www8.receita.fazenda.gov.br/SimplesNacional/Noticias/TodasNoticias.aspx',
};
const MAX_SIMPLES_ITENS = 40; // só os mais recentes (a página lista centenas)

/**
 * Fonte dedicada da Reforma Tributária: Comitê Gestor do IBS (CGIBS), órgão da LC 214/2025.
 * Lê o feed RSS oficial (XML estruturado) — mais robusto que raspar HTML: título, link,
 * data (dc:date) e resumo já vêm prontos. É o CGSN da Reforma.
 */
const REFORMA_CGIBS = {
  id: 'reforma-cgibs',
  nome: 'Reforma Tributária (CGIBS)',
  url: 'https://www.cgibs.gov.br/rss',
};

const MESES = {
  janeiro: 1, fevereiro: 2, marco: 3, 'março': 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

/** Tema por palavra-chave no título/resumo. */
function derivarTema(texto) {
  const t = String(texto || '').toLowerCase();
  if (/reforma tribut|ibs|cbs|lc\s*214|imposto seletivo|comit[êe] gestor|split payment|iva/.test(t)) return 'reforma';
  if (/simples nacional|cgsn|\bmei\b|microempreendedor|fator r|anexo (i|v)/.test(t)) return 'simples';
  if (/imposto de renda|irpf|irpj|dctf|sped|e-?social|malha|restitui|declara/.test(t)) return 'declaracoes';
  return 'geral';
}

/** Data a partir da URL gov.br (/noticias/AAAA/mes/...) ou de um texto com dd/mm/aaaa. */
function derivarData(link, textoTile) {
  const tx = String(textoTile || '');
  let m = tx.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  m = String(link || '').match(/\/noticias\/(20\d{2})\/([a-zç]+)?/i);
  if (m) {
    const ano = Number(m[1]);
    const mes = m[2] ? MESES[m[2].toLowerCase()] : null;
    if (ano) return new Date(ano, (mes || 1) - 1, 1);
  }
  return null;
}

/** Raspa uma página de notícias gov.br → lista de itens normalizados. */
async function scrapeGovBr(fonte) {
  const resp = await fetchComTimeout(fonte.url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const html = await resp.text();
  const $ = cheerio.load(html);
  const vistos = new Set();
  const itens = [];

  $('a').each((i, el) => {
    const titulo = $(el).text().replace(/\s+/g, ' ').trim();
    let href = $(el).attr('href') || '';
    if (!/\/noticias\/20\d{2}\//i.test(href)) return; // só artigos datados
    if (titulo.length < 20 || titulo.length > 200) return;
    try {
      href = new URL(href, fonte.url).href;
    } catch {
      return;
    }
    if (vistos.has(href)) return;
    vistos.add(href);

    // contexto (tile) para resumo + data
    const tile = $(el).closest('article, li, .tileItem, .summary, div');
    const textoTile = tile.text().replace(/\s+/g, ' ').trim();
    let resumo = textoTile.replace(titulo, '').trim();
    resumo = resumo.replace(/^[\s\-–|·]+/, '').slice(0, 280).trim() || null;
    const imagem = tile.find('img').attr('src') || null;

    itens.push({
      fonte: fonte.nome,
      titulo,
      link: href,
      resumo,
      imagem: imagem ? (() => { try { return normalizarImagemUrl(new URL(imagem, fonte.url).href); } catch { return null; } })() : null,
      tema: derivarTema(`${titulo} ${resumo || ''}`),
      data_publicacao: derivarData(href, textoTile),
    });
  });

  return itens;
}

/**
 * Raspa o portal oficial do Simples Nacional (CGSN) → itens `tema='simples'`.
 * A página é ASP.NET renderizada no servidor: título, data e resumo já vêm prontos,
 * numa única requisição (ao contrário da Câmara, sem fetch por item).
 */
async function scrapeSimplesNacional() {
  const resp = await fetchComTimeout(SIMPLES_NACIONAL.url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const html = await resp.text();
  const $ = cheerio.load(html);
  const itens = [];
  const vistos = new Set();

  $('#listaNoticias .row').has('h4 a[href*="NoticiaCompleta"]').each((i, row) => {
    if (itens.length >= MAX_SIMPLES_ITENS) return;
    const a = $(row).find('h4 a[href*="NoticiaCompleta"]').first();
    const titulo = a.text().replace(/\s+/g, ' ').trim();
    let href = a.attr('href') || '';
    if (!titulo || !href) return;
    try {
      href = new URL(href, SIMPLES_NACIONAL.url).href;
    } catch {
      return;
    }
    if (vistos.has(href)) return;
    vistos.add(href);

    // Linhas seguintes até a próxima notícia (tags + data/resumo).
    const seg = $(row).nextUntil('.row:has(h4 a[href*="NoticiaCompleta"])');
    const textoSeg = seg.text().replace(/\s+/g, ' ').trim();
    let data_publicacao = null;
    const md = textoSeg.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (md) data_publicacao = new Date(Number(md[3]), Number(md[2]) - 1, Number(md[1]));
    let resumo = textoSeg.replace(/Palavras-chave:.*?(?=\d{2}\/\d{2}\/\d{4}|$)/i, ' ');
    resumo = resumo.replace(/.*?\d{2}\/\d{2}\/\d{4}\s*-?\s*/, '').trim().slice(0, 320) || null;

    itens.push({
      fonte: SIMPLES_NACIONAL.nome,
      titulo,
      link: href,
      resumo,
      imagem: null,
      tema: 'simples',
      data_publicacao,
    });
  });

  return itens;
}

/**
 * Lê o feed RSS do Comitê Gestor do IBS (CGIBS) → itens `tema='reforma'`.
 * RSS 2.0: cada <item> traz title, link, dc:date (ISO) e description prontos.
 */
async function scrapeReformaCGIBS() {
  const resp = await fetchComTimeout(REFORMA_CGIBS.url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml' }, redirect: 'follow' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const xml = await resp.text();
  const $ = cheerio.load(xml, { xmlMode: true });
  const itens = [];
  const vistos = new Set();

  $('item').each((i, el) => {
    const item = $(el);
    const titulo = item.find('title').first().text().replace(/\s+/g, ' ').trim();
    const link = item.find('link').first().text().trim();
    if (!titulo || !link || vistos.has(link)) return;
    vistos.add(link);
    const resumo = item.find('description').first().text().replace(/\s+/g, ' ').trim().slice(0, 320) || null;
    const dataStr = item.find('dc\\:date').first().text().trim() || item.find('pubDate').first().text().trim();
    const dataObj = dataStr ? new Date(dataStr) : null;
    const imagem = item.find('enclosure').first().attr('url') || null;

    itens.push({
      fonte: REFORMA_CGIBS.nome,
      titulo,
      link,
      resumo,
      imagem,
      tema: 'reforma',
      data_publicacao: dataObj && !Number.isNaN(dataObj.getTime()) ? dataObj : null,
    });
  });

  return itens;
}

/**
 * Fonte "Leis": API de Dados Abertos da Câmara dos Deputados (JSON oficial).
 * Traz projetos que ALTERAM as leis-chave (LC 123 Simples, LC 214 / EC 132 Reforma)
 * com a situação da tramitação. É o que o dono de escritório precisa acompanhar.
 */
const CAMARA_API = 'https://dadosabertos.camara.leg.br/api/v2';
const KEYWORDS_LEIS = [
  'Simples Nacional',
  'reforma tributária',
  'Lei Complementar 214',
  'Lei Complementar 123',
  'IBS CBS',
  'Imposto Seletivo',
  'MEI microempreendedor',
  'Emenda Constitucional 132',
  'tributação consumo',
];
const MAX_LEIS_ITENS = 130; // teto p/ limitar buscas de detalhe

/** Estágio a partir do status: 'lei' (passou), 'arquivada' ou 'tramitando' (proposto). */
function classificarEstagio(situacao, tramitacao) {
  const t = `${situacao || ''} ${tramitacao || ''}`.toLowerCase();
  if (/transformad|convertid|norma jurídica|sancionad|promulgad/.test(t)) return 'lei';
  if (/arquivad|rejeitad|retirad|prejudicad/.test(t)) return 'arquivada';
  return 'tramitando';
}

async function fetchCamaraLeis() {
  const desde = new Date();
  desde.setMonth(desde.getMonth() - 40);
  const dataInicio = desde.toISOString().slice(0, 10);
  // Só mantém o que teve MOVIMENTAÇÃO nos últimos 15 meses (corta projetos velhos parados).
  const limiteRecente = new Date();
  limiteRecente.setMonth(limiteRecente.getMonth() - 15);
  const itens = [];
  const idsVistos = new Set();

  for (const kw of KEYWORDS_LEIS) {
    if (itens.length >= MAX_LEIS_ITENS) break;
    const url = `${CAMARA_API}/proposicoes?keywords=${encodeURIComponent(kw)}&dataApresentacaoInicio=${dataInicio}&ordem=DESC&ordenarPor=id&itens=20`;
    let lista;
    try {
      const r = await fetchComTimeout(url, { headers: { Accept: 'application/json' } });
      if (!r.ok) continue;
      lista = (await r.json()).dados || [];
    } catch {
      continue;
    }
    for (const p of lista) {
      if (itens.length >= MAX_LEIS_ITENS) break;
      if (idsVistos.has(p.id)) continue;
      idsVistos.add(p.id);
      let dataApres = null;
      let dataMov = null;
      let tramitacao = null;
      let situacao = null;
      try {
        const det = await (await fetchComTimeout(p.uri, { headers: { Accept: 'application/json' } })).json();
        dataApres = det.dados?.dataApresentacao || null;
        dataMov = det.dados?.statusProposicao?.dataHora || null;
        tramitacao = det.dados?.statusProposicao?.descricaoTramitacao || null;
        situacao = det.dados?.statusProposicao?.descricaoSituacao || null;
      } catch {
        /* sem detalhe; segue com o básico */
      }
      // Data = última movimentação (recência real); descarta o que está parado há muito tempo.
      const dataRef = dataMov || dataApres;
      const dataObj = dataRef ? new Date(dataRef) : null;
      if (dataObj && dataObj < limiteRecente) continue;

      const ementa = String(p.ementa || '').replace(/\s+/g, ' ').trim();
      const status = situacao || tramitacao;
      itens.push({
        fonte: 'Câmara dos Deputados',
        titulo: `${p.siglaTipo} ${p.numero}/${p.ano} — ${ementa.slice(0, 120)}${ementa.length > 120 ? '…' : ''}`,
        link: `https://www.camara.leg.br/propostas-legislativas/${p.id}`,
        resumo: `${ementa}${status ? `  •  Situação: ${status}` : ''}`.slice(0, 400),
        imagem: null,
        tema: 'leis',
        estagio: classificarEstagio(situacao, tramitacao),
        data_publicacao: dataObj,
      });
    }
  }
  return itens;
}

/** Insere/atualiza por link (não duplica). Devolve a LISTA de itens novos. */
async function salvarNoticias(itens) {
  const novos = [];
  for (const n of itens) {
    const r = await pool.query(
      `INSERT INTO noticias (fonte, tema, titulo, resumo, link, imagem, data_publicacao, estagio)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (link) DO UPDATE SET
         titulo = EXCLUDED.titulo,
         resumo = COALESCE(EXCLUDED.resumo, noticias.resumo),
         imagem = COALESCE(EXCLUDED.imagem, noticias.imagem),
         tema = EXCLUDED.tema,
         estagio = COALESCE(EXCLUDED.estagio, noticias.estagio)
       RETURNING (xmax = 0) AS inserida`,
      [n.fonte, n.tema, n.titulo, n.resumo, n.link, n.imagem, n.data_publicacao, n.estagio || null]
    );
    if (r.rows[0]?.inserida) novos.push(n);
  }
  return novos;
}

/** Atualiza todas as fontes. Fonte que falhar não derruba as outras. */
async function atualizarNoticias() {
  const relatorio = [];
  const itensNovos = [];
  for (const fonte of FONTES) {
    try {
      const itens = await scrapeGovBr(fonte);
      const novos = await salvarNoticias(itens);
      itensNovos.push(...novos);
      relatorio.push({ fonte: fonte.nome, coletadas: itens.length, novas: novos.length });
      console.log(`${LOG} ${fonte.nome}: ${itens.length} coletadas, ${novos.length} novas`);
    } catch (e) {
      relatorio.push({ fonte: fonte.nome, erro: e.message });
      logger.warn(LOG, `${fonte.nome} falhou: ${e.message}`);
    }
  }

  // Fonte dedicada do Simples Nacional (CGSN) — alimenta a aba "Simples" direto da fonte.
  try {
    const itensSimples = await scrapeSimplesNacional();
    const novosSimples = await salvarNoticias(itensSimples);
    itensNovos.push(...novosSimples);
    relatorio.push({ fonte: SIMPLES_NACIONAL.nome, coletadas: itensSimples.length, novas: novosSimples.length });
    console.log(`${LOG} ${SIMPLES_NACIONAL.nome}: ${itensSimples.length} coletadas, ${novosSimples.length} novas`);
  } catch (e) {
    relatorio.push({ fonte: SIMPLES_NACIONAL.nome, erro: e.message });
    logger.warn(LOG, `${SIMPLES_NACIONAL.nome} falhou: ${e.message}`);
  }

  // Fonte dedicada da Reforma Tributária (CGIBS) — alimenta a aba "Reforma" via RSS oficial.
  try {
    const itensReforma = await scrapeReformaCGIBS();
    const novosReforma = await salvarNoticias(itensReforma);
    itensNovos.push(...novosReforma);
    relatorio.push({ fonte: REFORMA_CGIBS.nome, coletadas: itensReforma.length, novas: novosReforma.length });
    console.log(`${LOG} ${REFORMA_CGIBS.nome}: ${itensReforma.length} coletadas, ${novosReforma.length} novas`);
  } catch (e) {
    relatorio.push({ fonte: REFORMA_CGIBS.nome, erro: e.message });
    logger.warn(LOG, `${REFORMA_CGIBS.nome} falhou: ${e.message}`);
  }

  // Fonte especial "Leis" — Câmara dos Deputados (atualizações/projetos das leis-chave).
  try {
    const itensLeis = await fetchCamaraLeis();
    const novosLeis = await salvarNoticias(itensLeis);
    itensNovos.push(...novosLeis);
    relatorio.push({ fonte: 'Câmara (Leis)', coletadas: itensLeis.length, novas: novosLeis.length });
    console.log(`${LOG} Câmara (Leis): ${itensLeis.length} coletadas, ${novosLeis.length} novas`);
  } catch (e) {
    relatorio.push({ fonte: 'Câmara (Leis)', erro: e.message });
    logger.warn(LOG, `Câmara (Leis) falhou: ${e.message}`);
  }

  return { novas: itensNovos.length, fontes: relatorio, itensNovos };
}

/** Lista do banco com filtros. */
async function listarNoticias({ tema, fonte, busca, limit = 40, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (tema && tema !== 'todos') {
    params.push(tema);
    where.push(`tema = $${params.length}`);
  }
  if (fonte && fonte !== 'todas') {
    params.push(fonte);
    where.push(`fonte = $${params.length}`);
  }
  if (busca) {
    params.push(`%${busca}%`);
    where.push(`(titulo ILIKE $${params.length} OR resumo ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  params.push(Math.min(100, Math.max(1, limit)));
  params.push(Math.max(0, offset));
  const sql = `
    SELECT id, fonte, tema, titulo, resumo, link, imagem, resumo_ia, estagio, data_publicacao, coletada_em
    FROM noticias
    ${whereSql}
    ORDER BY data_publicacao DESC NULLS LAST, coletada_em DESC
    LIMIT $${params.length - 1} OFFSET $${params.length}
  `;
  const r = await pool.query(sql, params);
  const tot = await pool.query(`SELECT COUNT(*)::int AS n FROM noticias ${whereSql}`, params.slice(0, params.length - 2));
  return {
    noticias: r.rows.map((noticia) => ({ ...noticia, imagem: normalizarImagemUrl(noticia.imagem) })),
    total: tot.rows[0]?.n ?? r.rows.length,
  };
}

// ── Digest Telegram + agendador (manhã + tarde) ─────────────────────
function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const ESTAGIO_TXT = { lei: '✅ Virou lei', tramitando: '📋 Em tramitação', arquivada: '🗄️ Arquivado' };
const TEMA_TXT = { reforma: 'Reforma', simples: 'Simples', declaracoes: 'Declarações', geral: 'Geral' };

/** Monta a mensagem HTML do digest a partir dos itens novos. */
function montarDigestTelegram(itensNovos, periodo) {
  const leis = itensNovos.filter((n) => n.tema === 'leis');
  const noticias = itensNovos.filter((n) => n.tema !== 'leis');
  const hoje = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const L = [`📊 <b>Radar Contábil</b> — ${hoje}${periodo ? ` · ${periodo}` : ''}`, ''];

  if (leis.length) {
    L.push(`⚖️ <b>Leis &amp; Projetos</b> — ${leis.length} novidade(s)`);
    const lei = leis.filter((n) => n.estagio === 'lei');
    const tram = leis.filter((n) => (n.estagio || 'tramitando') === 'tramitando');
    if (lei.length) {
      L.push(`\n${ESTAGIO_TXT.lei}`);
      lei.slice(0, 5).forEach((n) => L.push(`• ${escHtml(n.titulo).slice(0, 150)}\n  <a href="${n.link}">abrir →</a>`));
    }
    if (tram.length) {
      L.push(`\n${ESTAGIO_TXT.tramitando}`);
      tram.slice(0, 6).forEach((n) => L.push(`• ${escHtml(n.titulo).slice(0, 150)}\n  <a href="${n.link}">abrir →</a>`));
    }
    L.push('');
  }

  if (noticias.length) {
    L.push(`📰 <b>Notícias</b> — ${noticias.length} nova(s)`);
    noticias.slice(0, 6).forEach((n) => {
      const tag = TEMA_TXT[n.tema] || 'Geral';
      L.push(`• [${tag}] ${escHtml(n.titulo).slice(0, 130)}\n  <a href="${n.link}">abrir →</a>`);
    });
    L.push('');
  }

  L.push('🔎 Tudo em <b>Radar Contábil</b> (menu Notícias) no sistema.');
  return L.join('\n');
}

/** Conta notícias no banco referência. */
async function contarNoticias() {
  try {
    const r = await pool.query(`SELECT COUNT(*)::int AS n FROM noticias`);
    return r.rows[0]?.n || 0;
  } catch {
    return 0;
  }
}

/**
 * Se a tabela estiver vazia, coleta agora (provisionamento / 1º boot).
 * @param {{ forcar?: boolean }} [opts]
 */
async function garantirNoticiasIniciais(opts = {}) {
  const n = await contarNoticias();
  if (!opts.forcar && n > 0) {
    console.log(`${LOG} banco já tem ${n} notícia(s) — coleta inicial dispensada`);
    return { coletado: false, total: n, novas: 0 };
  }
  console.log(`${LOG} coletando notícias iniciais (tabela ${n === 0 ? 'vazia' : 'forçada'})…`);
  const r = await atualizarNoticias();
  const total = await contarNoticias();
  console.log(`${LOG} coleta inicial: +${r.novas} nova(s) · total ${total}`);
  return { coletado: true, total, novas: r.novas, fontes: r.fontes };
}

/** Coleta de todas as fontes e, havendo novidades, envia o digest no Telegram. */
async function coletarEEnviarDigest(periodo) {
  const r = await atualizarNoticias();
  if (!r.itensNovos.length) {
    console.log(`${LOG} digest (${periodo || 'manual'}): sem novidades`);
    return { enviado: false, novas: 0 };
  }
  const texto = montarDigestTelegram(r.itensNovos, periodo);
  const enviados = await enviarDigestNoticiasParaInscritos(texto);
  console.log(
    `${LOG} digest (${periodo || 'manual'}): ${r.itensNovos.length} novidade(s) → ${enviados} envio(s)`
  );
  return { enviado: enviados > 0, novas: r.itensNovos.length, enviados };
}

/**
 * Envia texto do Radar Contábil para todos os usuários com opt-in de notícias.
 * Usa o bot de cada escritório (não só o .env).
 */
async function enviarDigestNoticiasParaInscritos(texto) {
  const { getCentralPool } = require('../config/conexao');
  const telegramConfig = require('./telegram-config.service');
  const central = getCentralPool();
  let total = 0;

  try {
    const escritorios = await telegramConfig.listarEscritoriosComToken(central);
    for (const esc of escritorios) {
      const dests = await telegramConfig.listarDestinatariosNoticias(central, esc.id);
      for (const d of dests) {
        try {
          const ok = await telegram.enviarMensagem(texto, {
            token: esc.token,
            chatId: d.chatId,
            parseMode: 'HTML',
          });
          if (ok?.ok !== false) total += 1;
        } catch (e) {
          logger.warn(LOG, `digest → ${esc.slug}/${d.userId}: ${e.message}`);
        }
      }
    }
  } catch (e) {
    logger.warn(LOG, `fan-out notícias: ${e.message}`);
  }

  // Fallback legado: .env (Radar sem tenant)
  if (total === 0) {
    try {
      await telegram.enviarMensagem(texto, { parseMode: 'HTML' });
      total = 1;
    } catch (e) {
      logger.warn(LOG, `digest Telegram (.env) falhou: ${e.message}`);
    }
  }
  return total;
}

/** Amostra recente para o botão “Enviar teste” (com ou sem novidades do dia). */
async function montarAmostraNoticiasTeste() {
  const { noticias } = await listarNoticias({ limit: 5, offset: 0 });
  if (!noticias.length) {
    return (
      '📰 <b>Radar Contábil</b> — teste\n\n' +
      'Ainda não há notícias coletadas no banco.\n' +
      'Quando o agendador coletar novidades, você receberá aqui (se o opt-in estiver ligado).'
    );
  }
  return montarDigestTelegram(noticias, 'teste');
}

/** Guard restart-safe: marca a janela do dia; devolve true se JÁ tinha sido enviada. */
async function jaEnviouJanela(chave) {
  await pool.query(`CREATE TABLE IF NOT EXISTS noticias_digest_log (chave TEXT PRIMARY KEY, enviado_em TIMESTAMPTZ DEFAULT NOW())`);
  const r = await pool.query(
    `INSERT INTO noticias_digest_log (chave) VALUES ($1) ON CONFLICT (chave) DO NOTHING RETURNING chave`,
    [chave]
  );
  return r.rowCount === 0;
}

function janelaAtual() {
  const h = new Date().getHours();
  if (h >= 8 && h < 12) return 'manhã';
  if (h >= 13 && h < 18) return 'tarde';
  return null;
}

let _timerNoticias = null;

async function tickAgendadorNoticias() {
  // Se ainda não há nada no banco, coleta agora (não espera janela manhã/tarde)
  try {
    const n = await contarNoticias();
    if (n === 0) {
      console.log(`${LOG} agendador: tabela vazia — coleta imediata`);
      await atualizarNoticias();
      return;
    }
  } catch (e) {
    logger.warn(LOG, `contagem falhou: ${e.message}`);
  }

  const janela = janelaAtual();
  if (!janela) return;
  const chave = `${new Date().toISOString().slice(0, 10)}-${janela}`;
  try {
    if (await jaEnviouJanela(chave)) return; // já rodou nesta janela hoje
    console.log(`${LOG} agendador: coleta + digest (${janela})`);
    await coletarEEnviarDigest(janela);
  } catch (e) {
    logger.warn(LOG, `agendador falhou: ${e.message}`);
  }
}

/** Liga o agendador: checa periodicamente e dispara 1× de manhã e 1× à tarde. */
function iniciarAgendadorNoticias() {
  if (_timerNoticias) return { ativo: true };
  _timerNoticias = setInterval(tickAgendadorNoticias, 20 * 60 * 1000); // a cada 20 min
  // 1ª checagem rápida: se vazio, coleta; senão respeita janela
  setTimeout(tickAgendadorNoticias, 8 * 1000);
  console.log(`${LOG} agendador ativo — coleta se vazio + manhã (8–12h) e tarde (13–18h)`);
  return { ativo: true };
}

module.exports = {
  atualizarNoticias,
  listarNoticias,
  contarNoticias,
  garantirNoticiasIniciais,
  scrapeGovBr,
  scrapeSimplesNacional,
  scrapeReformaCGIBS,
  FONTES,
  coletarEEnviarDigest,
  montarDigestTelegram,
  montarAmostraNoticiasTeste,
  enviarDigestNoticiasParaInscritos,
  iniciarAgendadorNoticias,
};
