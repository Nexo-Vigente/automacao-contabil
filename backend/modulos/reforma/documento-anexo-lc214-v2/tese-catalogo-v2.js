/**
 * Busca tese no catálogo v2 para artigo + CNAEs do cliente.
 * Prefere `tesev2` (texto novo); fallback `porque` (tese v1).
 * Cobre: profissões (127), entra/dúvida/excluído no topo (130), blocos.
 */
'use strict';

const path = require('path');
const fs = require('fs');

const CAT_PATH = path.join(__dirname, '../../../data/auditoria_fiscal/V2/catalogo_enquadramento_v2.json');

let _cat = null;

/** Texto exibido no PDF/UI: tesev2 se existir, senão porque. */
function textoTeseRow(row) {
  const v2 = String(row?.tesev2 || '').trim();
  if (v2) return v2;
  return String(row?.porque || '').trim() || null;
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function rankStatus(s) {
  if (s === 'entra') return 3;
  if (s === 'duvida') return 2;
  if (s === 'excluido') return 1;
  return 0;
}

function carregarCatalogo() {
  if (_cat) return _cat;
  _cat = JSON.parse(fs.readFileSync(CAT_PATH, 'utf8'));
  return _cat;
}

function incisoDaLinha(row, meta) {
  if (meta?.inciso) return String(meta.inciso).toUpperCase();
  // Regime imóveis: campo art252 = I…V no catálogo
  if (row?.art252) return String(row.art252).toUpperCase();
  if (row?.inciso) return String(row.inciso).toUpperCase();
  const pq = String(textoTeseRow(row) || row?.porque || '');
  const m = pq.match(/\bart\.?\s*252\s*([IVXLC]+)\b/i)
    || pq.match(/\bart\.?\s*127\s*(?:inciso\s+)?([IVXLC]+)\b/i);
  return m ? m[1].toUpperCase() : null;
}

function pushMatch(out, row, meta) {
  const dig = onlyDigits(row.cnae).slice(0, 7);
  if (!dig) return;
  const texto = textoTeseRow(row);
  out.push({
    cnae: dig,
    status: meta.status,
    inciso: incisoDaLinha(row, meta),
    incisoNome: meta.incisoNome || null,
    sessao: meta.sessao,
    artigo: meta.artigo,
    nome: row.concla || row.nome_completo || row.descricao_orgao || null,
    nomeCompleto: row.nome_completo || null,
    // PDF/UI leem `porque`; valor = tesev2 (preferido) ou porque v1
    porque: texto,
    tesev2: String(row?.tesev2 || '').trim() || null,
    porqueV1: row.porque || null,
    fonteTese: row?.tesev2 ? 'tesev2' : (row?.porque ? 'porque' : null),
    viraFlag: !!row.vira_flag || meta.status === 'duvida',
    forma: row.forma || null,
  });
}

/** Todas as linhas do catálogo para um artigo/sessão. */
function linhasDoArtigo(artigoNum) {
  const cat = carregarCatalogo();
  const n = String(artigoNum).replace(/\D/g, '');
  const sess = cat.sessoes?.[n];
  if (!sess) return [];

  const out = [];
  const sessao = String(sess.sessao || sess.artigo || n);
  const artigo = String(sess.artigo || n);

  for (const status of ['entra', 'duvida', 'excluido']) {
    for (const row of sess[status] || []) {
      pushMatch(out, row, { status, sessao, artigo });
    }
  }

  for (const bloco of sess.blocos || []) {
    for (const status of ['entra', 'duvida', 'excluido']) {
      for (const row of bloco[status] || []) {
        pushMatch(out, row, {
          status,
          sessao,
          artigo,
          inciso: bloco.inciso || null,
          incisoNome: bloco.nome || bloco.rotulo || bloco.titulo_pdf || null,
        });
      }
    }
  }

  for (const prof of sess.profissoes || []) {
    const inciso = prof.inciso || null;
    const incisoNome = prof.nome || null;
    for (const status of ['entra', 'duvida', 'excluido']) {
      for (const row of prof[status] || []) {
        pushMatch(out, row, {
          status,
          sessao,
          artigo,
          inciso,
          incisoNome,
        });
      }
    }
  }

  return out;
}

/**
 * Melhor match para os CNAEs do cliente neste artigo.
 * Prefere entra > dúvida > excluído; entre iguais, o que tiver texto (tesev2/porque).
 */
function teseParaArtigo(artigoNum, cnaesCliente) {
  const digs = [...new Set(
    (cnaesCliente || []).map((c) => onlyDigits(c).slice(0, 7)).filter(Boolean),
  )];
  if (!digs.length) return null;

  const linhas = linhasDoArtigo(artigoNum);
  const hits = linhas.filter((l) => digs.includes(l.cnae));
  if (!hits.length) return null;

  hits.sort((a, b) => {
    const rs = rankStatus(b.status) - rankStatus(a.status);
    if (rs) return rs;
    const tb = (b.tesev2 || b.porque) ? 1 : 0;
    const ta = (a.tesev2 || a.porque) ? 1 : 0;
    return tb - ta;
  });

  const best = hits[0];
  return {
    ...best,
    cnaesMatch: hits.map((h) => h.cnae),
  };
}

/**
 * @param {object[]} ramos — enquadramentoLeve.ramos
 * @param {string} artigoNum
 */
function cnaesDoArtigoNosRamos(ramos, artigoNum) {
  const n = String(artigoNum).replace(/\D/g, '');
  const out = [];
  for (const r of ramos || []) {
    const arts = Array.isArray(r.artigos) && r.artigos.length
      ? r.artigos.map((a) => String(a).replace(/\D/g, ''))
      : String(r.artigosLabel || r.baseLegal || '').match(/\b\d{2,3}\b/g) || [];
    if (!arts.includes(n)) continue;
    if (r.cnae) out.push(r.cnae);
  }
  return out;
}

/**
 * Tese residual (sem redutor setorial) — arts. 14/16/18 + sessão sem_redutor_atividade.
 */
function teseSemRedutor(ramo) {
  const cat = carregarCatalogo();
  const sess = cat.sessoes?.sem_redutor_atividade;
  const dig = onlyDigits(ramo?.cnae).slice(0, 7);
  if (!dig) return null;

  const perfilId = ramo?.perfilId || 'servico_geral';
  const blocoId = ['comercio_geral', 'industria', 'servico_geral'].includes(perfilId)
    ? perfilId
    : 'servico_geral';
  const bloco = (sess?.blocos || []).find((b) => b.id === blocoId) || (sess?.blocos || [])[0];

  const fmt = dig.length === 7
    ? `${dig.slice(0, 4)}-${dig.slice(4, 5)}/${dig.slice(5)}`
    : dig;
  const nome = ramo?.cnaeNome || ramo?.nomeCompleto || fmt;

  const partes = [
    'SEM REDUTOR SETORIAL (nossa posição) — alíquota-padrão (fator 1). Tese completa.',
    sess?.lei_tese
      ? `Leis: ${sess.lei_tese}`
      : 'Leis: LC 214/2025 arts. 14, 16 e 18 — alíquota-padrão; art. 16: mesma alíquota para todas as operações, ressalvadas as hipóteses tipificadas na própria LC.',
    bloco?.o_que_e || null,
    ramo?.resumoTecnico || null,
    `1) CNAE ${fmt} — ${nome}: não tipificado nos regimes diferenciados de atividade (127, 129, 130, 252, 273, 277…).`,
    '2) Art. 16 LC 214/2025: a alíquota é a mesma para todas as operações com bens ou serviços, ressalvadas as hipóteses previstas nesta Lei Complementar — ausência de tipificação = regime padrão, não buraco.',
    '3) Redutor de produto (NCM) ou NBS é outra camada e não transforma esta atividade em redutor setorial.',
    'Recomendação: manter alíquota cheia nesta fatia; se o contador entender regime tipificado, pedir simulação com e sem e revisar CNAE/fato.',
  ].filter(Boolean);

  return {
    cnae: dig,
    status: 'padrao',
    inciso: null,
    incisoNome: null,
    sessao: 'sem_redutor_atividade',
    artigo: '16',
    nome,
    nomeCompleto: ramo?.cnaeNome ? `${fmt} — ${ramo.cnaeNome}` : null,
    porque: partes.join('\n\n'),
    viraFlag: false,
    forma: fmt,
    padrao: true,
    cnaesMatch: [dig],
  };
}

/**
 * Tese do card = catálogo do artigo específico, senão residual sem redutor.
 */
function teseParaRamo(ramo) {
  const dig = onlyDigits(ramo?.cnae).slice(0, 7);
  if (!dig) return null;

  const nums = Array.isArray(ramo?.artigos) && ramo.artigos.length
    ? ramo.artigos.map((a) => String(a).replace(/\D/g, ''))
    : String(ramo?.artigosLabel || ramo?.baseLegal || '').match(/\b\d{2,3}\b/g) || [];
  const espec = nums.filter((n) => !['14', '16', '18', '41', '47', '126'].includes(n));

  for (const n of espec) {
    const t = teseParaArtigo(n, [dig]);
    if (t) return t;
  }

  // Artigo principal já escolhido (ex. 273) sem linha no catálogo → tenta de novo no num do card
  if (ramo?.artigoPrincipal) {
    const t = teseParaArtigo(ramo.artigoPrincipal, [dig]);
    if (t) return t;
  }

  const fator = Number(ramo?.fatorAliquota);
  const semRedutor = !(fator < 1 && fator >= 0) && !(Number(ramo?.reducaoPct) > 0) && !espec.length;
  if (semRedutor || !espec.length) {
    return teseSemRedutor(ramo);
  }

  // Tem artigo específico mas sem porque no catálogo — ainda monta residual honesto
  return teseSemRedutor(ramo);
}

function limparCacheCatalogo() {
  _cat = null;
}

module.exports = {
  carregarCatalogo,
  limparCacheCatalogo,
  textoTeseRow,
  linhasDoArtigo,
  teseParaArtigo,
  teseParaRamo,
  teseSemRedutor,
  cnaesDoArtigoNosRamos,
  onlyDigits,
  rankStatus,
};
