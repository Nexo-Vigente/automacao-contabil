/**
 * Índice CNAE → entra | dúvida | excluído no catálogo v2 (estudo).
 * Fonte única do PDF Reforma v2 para artigo/fator do Anexo.
 */
'use strict';

const { carregar } = require('./dados-v2');

let _index = null;
let _fatorSessao = null;

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function rankStatus(s) {
  if (s === 'entra') return 3;
  if (s === 'duvida') return 2;
  if (s === 'excluido') return 1;
  return 0;
}

/**
 * Fator da sessão: sess.fator, senão o do único bloco com fator definido.
 * (Evita null→1 quando CNAEs estão na raiz e o % ficou só no bloco vazio.)
 */
function fatorSessaoEfetivo(sess) {
  if (sess?.fator != null && Number.isFinite(Number(sess.fator))) {
    return Number(sess.fator);
  }
  const comFator = (sess?.blocos || []).filter(
    (b) => b && b.fator != null && Number.isFinite(Number(b.fator)),
  );
  if (comFator.length === 1) return Number(comFator[0].fator);
  return null;
}

/** cClassTrib do CNAE → fator do bloco (ex. 284: 200021→0, 200049/200050→0,6). */
function fatorPorCClassTrib(row, sess) {
  const ct = String(row?.cClassTrib || '').replace(/\D/g, '');
  if (!ct) return null;
  for (const b of sess?.blocos || []) {
    const bCt = String(b?.cClassTrib || '').replace(/\D/g, '');
    if (bCt && bCt === ct && b.fator != null && Number.isFinite(Number(b.fator))) {
      return Number(b.fator);
    }
  }
  return null;
}

function montarFatorSessao(cat) {
  const map = Object.create(null);
  for (const sess of Object.values(cat.sessoes || {})) {
    const id = String(sess.sessao || sess.artigo || '').replace(/\D/g, '');
    if (!id) continue;
    const f = fatorSessaoEfetivo(sess);
    if (f != null) map[id] = f;
  }
  return map;
}

function montarIndex() {
  const cat = carregar('catalogo_enquadramento');
  _fatorSessao = montarFatorSessao(cat);
  const map = new Map();

  function indexRow(dig, status, row, extra = {}) {
    if (!dig) return;
    const prev = map.get(dig);
    if (prev && rankStatus(prev.status) >= rankStatus(status)) return;
    const sessao = extra.sessaoId ? String(extra.sessaoId).replace(/\D/g, '') : null;
    let fator = row.fator != null
      ? Number(row.fator)
      : (extra.fator != null ? Number(extra.fator) : null);
    if ((fator == null || !Number.isFinite(fator)) && sessao && _fatorSessao[sessao] != null) {
      fator = _fatorSessao[sessao];
    }
    map.set(dig, {
      status,
      cnae: dig,
      forma: row.forma || null,
      nome: row.concla || row.nome_completo || null,
      nomeCompleto: row.nome_completo || null,
      viraFlag: !!row.vira_flag || status === 'duvida',
      flagTexto: row.flag_texto_contador || null,
      sessao,
      blocoId: extra.blocoId || null,
      inciso: extra.inciso || null,
      redutor: row.redutor || extra.redutor || null,
      fator: Number.isFinite(fator) ? fator : null,
    });
  }

  for (const sess of Object.values(cat.sessoes || {})) {
    const sessaoId = String(sess.sessao || sess.artigo || '');
    const fSess = fatorSessaoEfetivo(sess);
    for (const status of ['entra', 'duvida', 'excluido']) {
      for (const row of sess[status] || []) {
        const fCt = fatorPorCClassTrib(row, sess);
        indexRow(onlyDigits(row.cnae).slice(0, 7), status, row, {
          sessaoId,
          // raiz: cClassTrib do bloco (284) > fator da sessão/bloco único
          fator: fCt != null ? fCt : fSess,
        });
      }
    }
    for (const bloco of sess.blocos || []) {
      for (const status of ['entra', 'duvida', 'excluido']) {
        for (const row of bloco[status] || []) {
          indexRow(onlyDigits(row.cnae).slice(0, 7), status, row, {
            sessaoId,
            blocoId: bloco.id || null,
            redutor: bloco.redutor || null,
            fator: bloco.fator != null ? bloco.fator : fSess,
            inciso: bloco.inciso || null,
          });
        }
      }
    }
    for (const prof of sess.profissoes || []) {
      for (const status of ['entra', 'duvida', 'excluido']) {
        for (const row of prof[status] || []) {
          indexRow(onlyDigits(row.cnae).slice(0, 7), status, row, {
            sessaoId,
            fator: fSess,
            inciso: prof.inciso || null,
          });
        }
      }
    }
  }
  return map;
}

function indexCatalogoCnae() {
  if (!_index) _index = montarIndex();
  return _index;
}

function statusCnaeCatalogo(cnae) {
  const dig = onlyDigits(cnae).slice(0, 7);
  if (!dig) return null;
  return indexCatalogoCnae().get(dig) || null;
}

/**
 * Resolve artigo + fator do card Anexo a partir do catálogo v2.
 * Se o CNAE não está no v2 → residual art. 16 (alíquota cheia).
 * Não usa o motor antigo de enquadramento para redutor.
 */
function resolverEnquadramentoCatalogoV2(cnae) {
  const dig = onlyDigits(cnae).slice(0, 7);
  const cat = statusCnaeCatalogo(dig);
  if (cat && (cat.status === 'entra' || cat.status === 'duvida') && cat.sessao) {
    const fator = cat.fator != null && Number.isFinite(Number(cat.fator))
      ? Number(cat.fator)
      : 1;
    const comRedutor = fator < 1;
    return {
      dig,
      cat,
      artigos: [String(cat.sessao)],
      artigosLabel: `art. ${cat.sessao}`,
      fatorAliquota: fator,
      reducaoPct: comRedutor ? Math.round((1 - fator) * 100) : 0,
      perfilId: cat.blocoId || `catalogo_v2_${cat.sessao}`,
      perfilNome: cat.nome || cat.nomeCompleto || `Sessão ${cat.sessao}`,
      baseLegal: `LC 214/2025, art. ${cat.sessao}`,
      mapaStatus: cat.status,
      inciso: cat.inciso || null,
      origem: 'catalogo_v2',
    };
  }
  return {
    dig,
    cat: cat || null,
    artigos: ['16'],
    artigosLabel: 'art. 16',
    fatorAliquota: 1,
    reducaoPct: 0,
    perfilId: 'sem_redutor_setorial',
    perfilNome: 'Sem redutor setorial',
    baseLegal: 'LC 214/2025, arts. 14 e 16',
    mapaStatus: cat?.status || null,
    inciso: null,
    origem: 'residual_v2',
  };
}

function limparIndexCatalogoCnae() {
  _index = null;
  _fatorSessao = null;
}

module.exports = {
  indexCatalogoCnae,
  statusCnaeCatalogo,
  resolverEnquadramentoCatalogoV2,
  limparIndexCatalogoCnae,
};
