/**
 * Mercadoria: CFOP → NCM → CNAE (espelho de reforma-codigo-servico).
 * xProd NÃO classifica. NCM sujo / sem casa → sem_match (auditoria), sem chute.
 * Satélite IBGE `cnae_x_ncm_ibge.json` (NCM→CNAE produtora, fila II).
 * Motor A (Auditoria): NCM aceitável pelos CNAEs do cartão?
 *            Motor B (redutor): `entrada.sem_redutor` (álcool/bebida cardápio) força fator 1
 *            sem remover 56xx do match de emissão.
 */
const fs = require('fs');
const path = require('path');
const { classificarCnaeDigitoV2 } = require('./documento-v2/classificar-cnae-v2');
const { familiaReceitaParaPerfil } = require('./documento-v2/familia-receita-v2');
const { porNcmFromIbgeV2 } = require('../auditoria-fiscal/af-maps');
const cfopTabela = require('./reforma-cfop-tabela.service');

// — mapa fino V2 (legado `cnae_x_ncm.json` permanece na raiz, intocado).
const MAPA_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'cnae_x_ncm_v2.json');
const SATELITE_IBGE_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'cnae_x_ncm_ibge_v2.json');
const NCM_REDUTOR_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'ncm_redutor_v2.json');
// Sem nbs_redutor_v2 ainda — permanece cópia de produção até existir base nova.
const NBS_REDUTOR_PATH = path.join(__dirname, '..', '..', 'data', 'reforma_tributaria', 'nbs_redutor.json');

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

/**
 * Mesma tabela CFOP de `reforma-anexo-cfop` (módulo sem dependências,
 * então não há require circular nem espelho para sair do lugar).
 */
const { isCfopNaoReceita, anexoPorCfop, motivoCfopSemFamilia } = cfopTabela;

let _mapa = null;
let _entradasOrdenadas = null;
let _porNcmIbge = null;
let _ncmRedutor = null;
let _ncmRedutorPrefs = null;
let _nbsRedutor = null;
let _nbsRedutorPrefs = null;

function maxPrefixLen(entrada) {
  return Math.max(0, ...(entrada.ncm_prefixos || []).map((p) => onlyDigits(p).length));
}

function carregarMapa() {
  if (!_mapa) {
    _mapa = JSON.parse(fs.readFileSync(MAPA_PATH, 'utf8'));
    _entradasOrdenadas = [...(_mapa.entradas || [])].sort((a, b) => maxPrefixLen(b) - maxPrefixLen(a));
    _porNcmIbge = null;
    if (fs.existsSync(SATELITE_IBGE_PATH)) {
      try {
        const sat = JSON.parse(fs.readFileSync(SATELITE_IBGE_PATH, 'utf8'));
        _porNcmIbge = sat.itens ? porNcmFromIbgeV2(sat) : (sat.por_ncm || {});
      } catch {
        _porNcmIbge = {};
      }
    } else {
      _porNcmIbge = {};
    }
  }
  return _mapa;
}

function resetMapaForTest() {
  _mapa = null;
  _entradasOrdenadas = null;
  _porNcmIbge = null;
  _ncmRedutor = null;
  _ncmRedutorPrefs = null;
  _nbsRedutor = null;
  _nbsRedutorPrefs = null;
}

/**
 * Carrega mapa NCM→redutor (Anexos LC 214). Informativo; não altera híbrido.
 */
function carregarNcmRedutor() {
  if (!_ncmRedutor) {
    _ncmRedutor = JSON.parse(fs.readFileSync(NCM_REDUTOR_PATH, 'utf8'));
    _ncmRedutorPrefs = Object.entries(_ncmRedutor.por_prefixo || {}).sort((a, b) => {
    if (b[0].length !== a[0].length) return b[0].length - a[0].length;
    const rank = (row) => {
      if (row.excluido || row.redutor == null) return 3; // exclusão vence empate de comprimento
      if (row.redutor === 'zero') return 2;
      if (row.redutor === 'reducao_60') return 1;
      return 0;
    };
    return rank(b[1]) - rank(a[1]);
  });
  }
  return _ncmRedutor;
}

/**
 * Lookup redutor por NCM (prefixo mais específico vence).
 * Fora dos anexos → null (alíquota cheia). Exclusões do texto da lei → null.
 * @returns {{ redutor: 'zero'|'reducao_60'|null, perfil: string|null, anexo: string|null, artigo?: string, item?: number }|null}
 */
function redutorPorNcm(ncm) {
  carregarNcmRedutor();
  const info = typeof ncm === 'object' && ncm?.ok ? ncm : normalizarNcm(ncm);
  const d = info?.ok ? info.ncm : onlyDigits(ncm);
  if (!d) return null;

  let best = null;
  for (const [pref, row] of _ncmRedutorPrefs || []) {
    if (!pref || !d.startsWith(pref)) continue;
    if (!best || pref.length > best.pref.length) {
      best = { pref, row };
      // lista já ordenada por comprimento desc — primeiro match é o mais longo
      break;
    }
  }
  if (!best) return null;
  if (best.row.excluido || best.row.redutor == null) return null;
  return {
    redutor: best.row.redutor,
    perfil: best.row.perfil || null,
    anexo: best.row.anexo || null,
    artigo: best.row.artigo || null,
    item: best.row.item != null ? best.row.item : null,
  };
}

/** Rótulo curto p/ PDF: Zero / −60% / Cheia */
function rotuloRedutorNcm(hit) {
  if (!hit || !hit.redutor) return 'Cheia';
  if (hit.redutor === 'zero') return 'Zero';
  if (hit.redutor === 'reducao_60') return '−60%';
  return 'Cheia';
}

/**
 * Soma valores de topItens (comércio) por faixa de redutor NCM.
 * Informativo; não muda cálculo.
 */
function resumirRedutorPorTopItens(porCnaeLinhas) {
  const acc = { zero: 0, reducao_60: 0, cheia: 0, total: 0 };
  for (const e of porCnaeLinhas || []) {
    for (const p of e.topItens || []) {
      const v = Number(p.valor) || 0;
      if (!(v > 0)) continue;
      acc.total += v;
      const hit = p.ncm ? redutorPorNcm(p.ncm) : null;
      if (hit?.redutor === 'zero') acc.zero += v;
      else if (hit?.redutor === 'reducao_60') acc.reducao_60 += v;
      else acc.cheia += v;
    }
    const outros = Number(e.outrosValor) || 0;
    if (outros > 0) {
      acc.total += outros;
      acc.cheia += outros;
    }
  }
  const pct = (x) => (acc.total > 0 ? (100 * x) / acc.total : 0);
  return {
    ...acc,
    pctZero: pct(acc.zero),
    pct60: pct(acc.reducao_60),
    pctCheia: pct(acc.cheia),
  };
}

/**
 * Carrega mapa NBS→redutor (Anexos II/III/X). Informativo.
 */
function carregarNbsRedutor() {
  if (!_nbsRedutor) {
    _nbsRedutor = JSON.parse(fs.readFileSync(NBS_REDUTOR_PATH, 'utf8'));
    _nbsRedutorPrefs = Object.entries(_nbsRedutor.por_prefixo || {}).sort(
      (a, b) => b[0].length - a[0].length
    );
  }
  return _nbsRedutor;
}

function normalizarNbs(nbs) {
  let d = onlyDigits(nbs);
  if (!d) return '';
  if (d.length === 7) d = `${d}0`;
  return d;
}

/**
 * Lookup redutor por NBS (prefixo mais específico vence).
 * @returns {{ redutor: 'zero'|'reducao_60'|null, perfil, anexo, artigo?, item? }|null}
 */
function redutorPorNbs(nbs) {
  carregarNbsRedutor();
  const d = normalizarNbs(nbs);
  if (!d) return null;
  for (const [pref, row] of _nbsRedutorPrefs || []) {
    if (!pref || !d.startsWith(pref)) continue;
    if (row.excluido || row.redutor == null) return null;
    return {
      redutor: row.redutor,
      perfil: row.perfil || null,
      anexo: row.anexo || null,
      artigo: row.artigo || null,
      item: row.item != null ? row.item : null,
    };
  }
  return null;
}

/**
 * Via código LC 116 / cTribNac → NBS do Anexo VIII → redutor.
 * Aceita também NBS direto (`1.2301.11.00`). Lazy-require evita ciclo com codigo-servico.
 */
function redutorPorCodigoServico(codigo) {
  const raw = String(codigo || '').trim();
  if (!raw) return null;
  if (/^\d\.\d{4}/.test(raw)) return redutorPorNbs(raw);
  // eslint-disable-next-line global-require
  const reformaCod = require('./reforma-codigo-servico.service');
  const hit = reformaCod.resolverNbsPorCodigoServico(raw);
  if (!hit?.nbs?.length) return null;
  for (const n of hit.nbs) {
    const cod = typeof n === 'string' ? n : n.codigo;
    const r = redutorPorNbs(cod);
    if (r) return r;
  }
  return null;
}

/** Alias de rótulo (mesmo Zero/−60%/Cheia). */
function rotuloRedutorNbs(hit) {
  return rotuloRedutorNcm(hit);
}

/**
 * Resumo % redutor nas linhas de serviço (topItens.ncm = código LC116).
 */
function resumirRedutorServicoPorTopItens(porCnaeLinhas) {
  const acc = { zero: 0, reducao_60: 0, cheia: 0, total: 0 };
  for (const e of porCnaeLinhas || []) {
    for (const p of e.topItens || []) {
      const v = Number(p.valor) || 0;
      if (!(v > 0)) continue;
      acc.total += v;
      const hit = p.nbs
        ? redutorPorNbs(p.nbs)
        : redutorPorCodigoServico(p.codigo || p.ncm);
      if (hit?.redutor === 'zero') acc.zero += v;
      else if (hit?.redutor === 'reducao_60') acc.reducao_60 += v;
      else acc.cheia += v;
    }
    const outros = Number(e.outrosValor) || 0;
    if (outros > 0) {
      acc.total += outros;
      acc.cheia += outros;
    }
  }
  const pct = (x) => (acc.total > 0 ? (100 * x) / acc.total : 0);
  return {
    ...acc,
    pctZero: pct(acc.zero),
    pct60: pct(acc.reducao_60),
    pctCheia: pct(acc.cheia),
  };
}

function normalizarNcm(ncm) {
  const d = onlyDigits(ncm);
  if (!d) return { ok: false, motivo: 'vazio' };
  if (/^1+$/.test(d) || d === '00000000') return { ok: false, motivo: 'placeholder' };
  return { ok: true, ncm: d };
}

function entradaCasaFamilia(entrada, familia) {
  if (!familia || !entrada?.familias_cfop?.length) return true;
  return entrada.familias_cfop.includes(familia);
}

function entradaIbgePorNcm(ncm8) {
  carregarMapa();
  const row = _porNcmIbge?.[ncm8];
  if (!row?.cnaes?.length) return null;
  return {
    id: `ibge_ncm_${ncm8}`,
    ncm_prefixos: [ncm8],
    cnaes: row.cnaes,
    perfis: ['industria'],
    exclui_perfis: ['comercio_geral', 'restaurante_bar', 'hotelaria'],
    exclui_cnaes_prefixos: ['47', '5611', '5612', '5620', '5630'],
    familias_cfop: row.familias_cfop || ['II'],
 nota: ` CONCLA NCM×CNAE (${row.origem || 'ibge'})`,
    _origem: 'ibge_satelite',
  };
}

/**
 * Entrada do mapa com o prefixo NCM mais longo que casa.
 * Empate de comprimento → mapa principal vence o satélite IBGE;
 * `familia` (I/II) filtra sem descartar o segundo melhor.
 * @param {string|object} ncm
 * @param {{ familia?: string }} [opts]
 * @returns {object|null}
 */
function entradaPorNcm(ncm, opts = {}) {
  carregarMapa();
  const familia = opts.familia || null;
  const info = typeof ncm === 'object' && ncm?.ok ? ncm : normalizarNcm(ncm);
  const d = info?.ok ? info.ncm : (typeof ncm === 'string' ? onlyDigits(ncm) : '');
  if (!d || (info && !info.ok)) return null;

  const candidatos = [];
  for (const e of _entradasOrdenadas || []) {
    let bestPref = 0;
    for (const pref of e.ncm_prefixos || []) {
      const p = onlyDigits(pref);
      if (p && d.startsWith(p) && p.length > bestPref) bestPref = p.length;
    }
    if (bestPref > 0 && entradaCasaFamilia(e, familia)) {
      candidatos.push({ len: bestPref, prio: 0, e });
    }
  }

  const ibge = entradaIbgePorNcm(d.length >= 8 ? d.slice(0, 8) : d.padStart(8, '0'));
  if (ibge && entradaCasaFamilia(ibge, familia)) {
    candidatos.push({ len: 8, prio: 1, e: ibge });
  }

  if (!candidatos.length) return null;
  candidatos.sort((a, b) => (b.len - a.len) || (a.prio - b.prio));
  return candidatos[0].e;
}

function cnaeCasaPrefixo(cnae, prefixos) {
  const dig = onlyDigits(cnae);
  if (!dig) return false;
  return (prefixos || []).some((p) => {
    const pd = onlyDigits(p);
    return pd && dig.startsWith(pd);
  });
}

function perfilDoCnae(cnae) {
  return classificarCnaeDigitoV2(cnae);
}

/**
 * Perfil cuja atividade **origina** o que vende (produção do estabelecimento),
 * não só revende mercadoria de terceiros. CFOP …101 casa com esses CNAEs.
 * ≠ Anexo II do Simples (eixo separado: preparo de comida pode ser 5101 + Anexo I).
 */
function perfilOriginaProducaoEstabelecimento(perfilId) {
  const id = String(perfilId || '');
  if (id === 'industria') return true;
  if (id === 'restaurante_bar' || id === 'hotelaria') return true;
  if (id === 'alimentos_art135') return true;
  return false;
}

/** CNAE do CNPJ elegível à natureza CFOP I (revenda) ou II (produção do estabelecimento). */
function cnaesElegiveisFamilia(cnaesEmpresa, familia) {
  const out = [];
  for (const c of cnaesEmpresa || []) {
    const dig = onlyDigits(c);
    if (!dig) continue;
    const enq = perfilDoCnae(dig);
    const pid = enq?.perfilId;
    const fam = familiaReceitaParaPerfil(pid);
    if (familia === 'I') {
      // Revenda: comércio + bar/hotel (ambos) + outros merc — não força indústria pura
      if (pid === 'industria') continue;
      if (fam === 'merc' || fam === 'ambos') out.push(dig);
    } else if (familia === 'II') {
      // Produção do estabelecimento (CFOP …101): indústria E preparo (restaurante/hotel).
      // NÃO excluir restaurante_bar — SEFAZ-SP trata preparo como transformação (RC 20217+).
      // comércio_geral puro (ex. bike) continua fora → auditoria se emitir 5101 sem CNAE fábrica.
      if (pid === 'comercio_geral') continue;
      if (
        perfilOriginaProducaoEstabelecimento(pid)
        || pid === 'industria'
        || fam === 'merc'
        || fam === 'ambos'
      ) {
        out.push(dig);
      }
    }
  }
  return [...new Set(out)];
}

/** Cartão tem algum CNAE que explica CFOP de produção sem ser “falta Anexo II”. */
function empresaTemOrigemProducao(cnaesEmpresa) {
  for (const c of cnaesEmpresa || []) {
    const dig = onlyDigits(c);
    if (!dig) continue;
    if (perfilOriginaProducaoEstabelecimento(perfilDoCnae(dig)?.perfilId)) return true;
  }
  return false;
}

function aplicarExclusoes(cnaes, entrada) {
  let list = [...cnaes];
  const exclPerf = new Set(entrada?.exclui_perfis || []);
  const exclPref = entrada?.exclui_cnaes_prefixos || [];
  if (exclPerf.size) {
    list = list.filter((c) => !exclPerf.has(perfilDoCnae(c)?.perfilId));
  }
  if (exclPref.length) {
    list = list.filter((c) => !cnaeCasaPrefixo(c, exclPref));
  }
  return list;
}

/**
 * Motor B — fator efetivo após resolve de emissão.
 * `sem_redutor` na entrada (álcool art. 273 §2 III / bebida ≠ preparo) força 1
 * mesmo com CNAE restaurante_bar. Não usar exclusão de 56xx pra isso.
 */
function fatorEfetivo(enq, entrada) {
  if (entrada?.sem_redutor) return 1;
  const f = enq?.fatorAliquota;
  if (f == null || Number.isNaN(Number(f))) return 1;
  return Number(f);
}

function temRedutorEfetivo(enq, entrada, fator) {
  if (entrada?.sem_redutor) return false;
  return !!enq?.temRedutor || Number(fator) < 1;
}

function intersecaoComMapa(cnaesEmp, entrada) {
  if (!entrada) return [];
  const prefs = entrada.cnaes || [];
  return (cnaesEmp || []).filter((c) => cnaeCasaPrefixo(c, prefs));
}

/**
 * Default fila I sem entrada específica: bar NÃO herda (não é preparo).
 * Fica só comércio_geral (e afins merc sem redutor bar).
 */
function defaultNaoEBar(cnaesElegiveis) {
  return (cnaesElegiveis || []).filter((c) => {
    const id = perfilDoCnae(c)?.perfilId;
    return id && id !== 'restaurante_bar' && id !== 'hotelaria';
  });
}

/**
 * @param {{ cfop?: string, ncm?: string, cnaesEmpresa?: string[], cnaePrincipal?: string }} p
 */
function classificarNotaMercadoria({ cfop, ncm, cnaesEmpresa, cnaePrincipal } = {}) {
  const vazio = {
    cfop: cfop ? String(cfop) : null,
    ncm: ncm ? String(ncm) : null,
    familia: null,
    entradaId: null,
    cnaeResolvido: null,
    cnaesCandidatos: [],
    cnaesMapa: [],
    fator: null,
    perfilId: null,
    perfilNome: null,
    confianca: 'baixa',
    desempate: null,
    status: 'sem_dados',
    temRedutor: false,
    auditoria: null,
  };

  if (isCfopNaoReceita(cfop)) {
    return { ...vazio, status: 'cfop_nao_receita' };
  }
  const familia = anexoPorCfop(cfop);
  if (!familia) {
    return {
      ...vazio,
      status: 'cfop_sem_familia',
      auditoria: motivoCfopSemFamilia(cfop) || 'cfop_sem_familia',
    };
  }
  vazio.familia = familia;

  const ncmInfo = normalizarNcm(ncm);
  let elegiveis = cnaesElegiveisFamilia(cnaesEmpresa, familia);

  // Placeholder (11111111): sempre auditoria — nunca fallback.
  if (!ncmInfo.ok && ncmInfo.motivo === 'placeholder') {
    return {
      ...vazio,
      ncm: onlyDigits(ncm) || null,
      status: 'ncm_sujo',
      auditoria: 'ncm_invalido_ou_placeholder',
      cnaesCandidatos: familia === 'I' ? defaultNaoEBar(elegiveis) : elegiveis,
    };
  }

  if (!ncmInfo.ok) {
    // Sem NCM no XML: só resolve se restar 1 CNAE na fila (não chuta entre vários).
    const candidatosSem = familia === 'I'
      ? defaultNaoEBar(elegiveis)
      : elegiveis.filter((c) => perfilDoCnae(c)?.perfilId === 'industria').length
        ? elegiveis.filter((c) => perfilDoCnae(c)?.perfilId === 'industria')
        : elegiveis;
    vazio.cnaesCandidatos = candidatosSem;
    if (candidatosSem.length === 1) {
      const dig = candidatosSem[0];
      const enq = perfilDoCnae(dig);
      const fator = enq?.fatorAliquota == null || Number.isNaN(Number(enq.fatorAliquota))
        ? 1
        : Number(enq.fatorAliquota);
      return {
        ...vazio,
        cnaeResolvido: dig,
        fator,
        perfilId: enq?.perfilId || (familia === 'I' ? 'comercio_geral' : 'industria'),
        perfilNome: enq?.perfilNome || null,
        confianca: 'baixa',
        desempate: 'unico_cnae_sem_ncm',
        status: 'resolvido',
        temRedutor: !!enq?.temRedutor || fator < 1,
        auditoria: 'fallback_sem_ncm',
      };
    }
    return {
      ...vazio,
      status: 'ncm_sujo',
      auditoria: candidatosSem.length ? 'ncm_ausente_multiplos_cnaes' : 'ncm_invalido_ou_placeholder',
    };
  }
  const ncmNorm = ncmInfo.ncm;
  vazio.ncm = ncmNorm;

  carregarMapa();
 // Passa familia para não descartar o 2º melhor (ex. IBGE II vs comércio I)
  const entrada = entradaPorNcm(ncmNorm, { familia });

  let candidatos;
  let cnaesMapa = [];

  if (entrada) {
    vazio.entradaId = entrada.id;
    cnaesMapa = [...(entrada.cnaes || [])];
    candidatos = intersecaoComMapa(elegiveis, entrada);
    candidatos = aplicarExclusoes(candidatos, entrada);
 // Satélite IBGE é classe produtora estreita (ex. 1092 vs CNPJ 1091).
    // Se ∩ vazia, cai no residual de capítulo indústria (pré-satélite) sem apagar cnaesMapa.
    if (!candidatos.length && entrada._origem === 'ibge_satelite' && familia === 'II') {
      const capInd = (_entradasOrdenadas || []).find((e) => e.id === 'industria_capitulos_hs');
      if (capInd) {
        candidatos = aplicarExclusoes(intersecaoComMapa(elegiveis, capInd), capInd);
        if (candidatos.length) {
          vazio.desempate = 'fallback_capitulo_apos_ibge';
        }
      }
    }
  } else if (familia === 'I') {
    // Sem regra positiva: default "não é bar"
    candidatos = defaultNaoEBar(elegiveis);
    cnaesMapa = [];
  } else {
    // II sem regra específica de NCM: candidatos da fila produção
    candidatos = elegiveis.slice();
    cnaesMapa = [];
  }

  vazio.cnaesCandidatos = candidatos;
  vazio.cnaesMapa = cnaesMapa;

  if (!candidatos.length) {
    return {
      ...vazio,
      status: 'sem_match',
      auditoria: entrada ? 'ncm_sem_cnae_no_cnpj' : 'ncm_sem_regra_e_sem_comercio',
    };
  }

  const classifs = candidatos.map((c) => ({ cnae: c, enq: perfilDoCnae(c) }));
  // Motor B: ambiguidade só com fatores efetivos (sem_redutor unifica álcool em 1)
  const fatores = [...new Set(classifs.map((x) => String(fatorEfetivo(x.enq, entrada))))];
  const empOrder = (cnaesEmpresa || []).map((c) => onlyDigits(c));
  const principal = onlyDigits(cnaePrincipal) || empOrder[0] || null;
  let desempate = vazio.desempate || null;

  if (fatores.length > 1) {
    if (!principal || !candidatos.includes(principal)) {
      return {
        ...vazio,
        status: 'ambiguidade_fator',
        confianca: 'baixa',
        cnaeResolvido: null,
        fator: null,
        auditoria: 'ambiguidade_fator',
      };
    }
    desempate = 'cnae_principal';
  }

  candidatos.sort((a, b) => {
    const ia = empOrder.indexOf(a);
    const ib = empOrder.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
  const escolhido = desempate === 'cnae_principal' ? principal : candidatos[0];
  const pick = classifs.find((x) => x.cnae === escolhido) || classifs[0];
  const fator = fatorEfetivo(pick.enq, entrada);
  const perfilId = pick.enq?.perfilId || (familia === 'I' ? 'comercio_geral' : 'industria');
  const perfilNome = pick.enq?.perfilNome
    || (perfilId === 'comercio_geral' ? 'Comércio em geral (sem redutor setorial)' : null);

  return {
    ...vazio,
    cnaeResolvido: pick.cnae,
    fator,
    perfilId,
    perfilNome,
    confianca: candidatos.length === 1 ? 'alta' : (entrada ? 'media' : 'media'),
    desempate,
    status: 'resolvido',
    temRedutor: temRedutorEfetivo(pick.enq, entrada, fator),
    auditoria: null,
  };
}

/**
 * CNPJ cruza algum prefixo do mapa? (mesmo critério da interseção do motor).
 */
function cnpjCruzaCnaesMapa(cnaesEmpresa, cnaesMapa) {
  const emp = (cnaesEmpresa || []).map(onlyDigits).filter(Boolean);
  const mapa = (cnaesMapa || []).map(onlyDigits).filter(Boolean);
  if (!emp.length || !mapa.length) return false;
  return emp.some((e) => mapa.some((p) => e.startsWith(p) || p.startsWith(e)));
}

/** Catálogo CGSN — CNAE 7 dígitos + nome (para PDF Auditoria). */
const CNAE_ANEXOS_PATH = path.join(__dirname, '..', '..', 'data', 'cnaes_permitidos_sn', 'cnae_anexos.json');
let _cnaeAnexos = null;

function carregarCnaeAnexos() {
  if (_cnaeAnexos) return _cnaeAnexos;
  try {
    const raw = JSON.parse(fs.readFileSync(CNAE_ANEXOS_PATH, 'utf8'));
    const itens = raw.itens || [];
    const byCod = new Map();
    const lista = [];
    for (const it of itens) {
      const dig = onlyDigits(it.codigo_cnae);
      const nome = String(it.descricao_atividade || '').trim();
      if (!dig || !nome) continue;
      byCod.set(dig, nome);
      lista.push({ codigo: dig, nome });
    }
    lista.sort((a, b) => b.codigo.length - a.codigo.length || a.codigo.localeCompare(b.codigo));
    _cnaeAnexos = { byCod, lista };
  } catch (_) {
    _cnaeAnexos = { byCod: new Map(), lista: [] };
  }
  return _cnaeAnexos;
}

function truncNomeCnae(nome, max = 52) {
  const s = String(nome || '').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

/**
 * Resolve prefixo do mapa → CNAE 7 dígitos + nome (CGSN ou perfil LC 214).
 * @returns {{ codigo: string, nome: string }|null}
 */
function resolverCnaeMapaComNome(prefixo) {
  const p = onlyDigits(prefixo);
  if (!p) return null;
  const cat = carregarCnaeAnexos();
  if (cat.byCod.has(p)) {
    return { codigo: p, nome: truncNomeCnae(cat.byCod.get(p)) };
  }
  // Prefixo curto → 1º CNAE completo do catálogo que começa com ele (mais específico primeiro)
  const hit = cat.lista.find((x) => x.codigo.startsWith(p) || (p.length >= 4 && p.startsWith(x.codigo.slice(0, p.length))));
  if (hit && hit.codigo.startsWith(p)) {
    return { codigo: hit.codigo, nome: truncNomeCnae(hit.nome) };
  }
  const enq = perfilDoCnae(p);
  const nome = enq?.perfilNome || null;
  if (nome) return { codigo: p, nome: truncNomeCnae(nome) };
  return { codigo: p, nome: 'atividade do mapa' };
}

/**
 * Escolhe até `limite` CNAEs do mapa com código completo + nome (PDF legível).
 * Prefere CNAE 7 dígitos com descrição CGSN.
 * Se o cartão já tem food service (56xx), prioriza 56 no rótulo
 * nunca empurrar “cadastre 472” quando 56 do mapa já cobre a operação.
 */
function exemplosCnaeMapaComNome(cnaesMapa, opts = {}) {
  const limite = opts.limite != null ? Number(opts.limite) : 2;
  const list = [...new Set((cnaesMapa || []).map(onlyDigits).filter(Boolean))];
  if (!list.length) return [];

  const emp = (opts.cnaesEmpresa || []).map(onlyDigits).filter(Boolean);
  const cartaoFood = emp.some((c) => c.startsWith('56'));
  const cartaoVarejo = emp.some((c) => c.startsWith('47') || c.startsWith('46'));
  const mapaFood = list.some((c) => c.startsWith('56'));
  // Cartão food + mapa tem 56 → sugerir 56 primeiro (não 471/472).
  // Cartão só varejo → 47 primeiro. Sem sinal → ordem histórica.
  let preferidos;
  if (cartaoFood && mapaFood) {
    preferidos = ['5611', '5612', '5620', '5630', '4723', '4722', '4712', '4711', '4721', '4729', '8630', '8610'];
  } else if (cartaoVarejo && !cartaoFood) {
    preferidos = ['4712', '4723', '4722', '4729', '4711', '4721', '5611', '5620', '8630', '8610'];
  } else {
    preferidos = ['4712', '4723', '4722', '4729', '4711', '4721', '5611', '5620', '8630', '8610'];
  }
  const ordenados = [
    ...preferidos.filter((p) => list.some((c) => c === p || c.startsWith(p) || p.startsWith(c))),
    ...list.filter((c) => c.length >= 4).sort((a, b) => b.length - a.length),
    ...list,
  ];
  const seen = new Set();
  const out = [];
  const candidatos = [];
  for (const pref of ordenados) {
    const r = resolverCnaeMapaComNome(pref);
    if (!r || seen.has(r.codigo)) continue;
    seen.add(r.codigo);
    candidatos.push(r);
  }
  // 7 dígitos com nome de catálogo primeiro
  candidatos.sort((a, b) => {
    const foodBoost = (cod) => (cartaoFood && mapaFood && String(cod).startsWith('56') ? 3 : 0);
    const sa = (a.codigo.length >= 7 ? 2 : 0) + (a.nome && !a.nome.includes('sem redutor') ? 1 : 0) + foodBoost(a.codigo);
    const sb = (b.codigo.length >= 7 ? 2 : 0) + (b.nome && !b.nome.includes('sem redutor') ? 1 : 0) + foodBoost(b.codigo);
    return sb - sa;
  });
  for (const r of candidatos) {
    out.push(r);
    if (out.length >= limite) break;
  }
  return out;
}

/**
 * Rótulo “CNAE completo — nome” (não “comércio cap. HS”).
 */
function rotuloCnaesMapaHumano(cnaesMapa, opts = {}) {
  const lim = opts.limite != null ? Number(opts.limite) : 2;
  const ex = exemplosCnaeMapaComNome(cnaesMapa, { ...opts, limite: lim });
  if (!ex.length) return 'sem CNAE no mapa';
  const txt = ex.map((x) => `${x.codigo} — ${x.nome}`).join(' · ');
  const list = [...new Set((cnaesMapa || []).map(onlyDigits).filter(Boolean))];
  if (list.length > lim) return `${txt} · +outros`;
  return txt;
}

/**
 * Top N códigos (NCM/serviço) do bucket Auditoria com CNAEs do mapa.
 * Agrega por código (soma nomes distintos), não classifica por xProd.
 *
 * @param {Iterable<{ ncm?: string|null, nome?: string|null, valor?: number, cnaesMapa?: string[], entradaId?: string|null }>} produtos
 * @param {{ valorLinha?: number, cnaesEmpresa?: string[], limite?: number }} [opts]
 */
function montarMapaAuditoriaDeProdutos(produtos, opts = {}) {
  const limite = opts.limite != null ? Number(opts.limite) : 8;
  const valorLinha = Number(opts.valorLinha) || 0;
  const cnaesEmpresa = opts.cnaesEmpresa || [];
  const byCod = new Map();

  for (const p of produtos || []) {
    const cod = p.ncm ? String(p.ncm).trim() : null;
    const key = cod || 'sem-codigo';
    const cur = byCod.get(key) || {
      codigo: cod,
      nome: p.nome || null,
      valor: 0,
      cnaesMapa: [],
      entradaId: null,
    };
    cur.valor = Math.round((cur.valor + (Number(p.valor) || 0)) * 100) / 100;
    if (!cur.nome && p.nome) cur.nome = p.nome;
    if (!(cur.cnaesMapa || []).length && (p.cnaesMapa || []).length) {
      cur.cnaesMapa = [...p.cnaesMapa];
    }
    if (!cur.entradaId && p.entradaId) cur.entradaId = p.entradaId;
    byCod.set(key, cur);
  }

  const arr = [...byCod.values()].sort((a, b) => b.valor - a.valor);
  const top = arr.slice(0, Math.max(0, limite)).map((x) => {
    const exemplos = exemplosCnaeMapaComNome(x.cnaesMapa, {
      entradaId: x.entradaId,
      limite: 2,
      cnaesEmpresa,
    });
    return {
      codigo: x.codigo,
      nome: x.nome,
      valor: x.valor,
      pct: valorLinha > 0 ? Math.round((x.valor / valorLinha) * 1000) / 10 : 0,
      cnaesMapa: x.cnaesMapa || [],
      entradaId: x.entradaId || null,
      cnaesMapaExemplos: exemplos,
      mapaRotulo: rotuloCnaesMapaHumano(x.cnaesMapa, {
        entradaId: x.entradaId,
        limite: 2,
        cnaesEmpresa,
      }),
      cnpjIntersecao: cnpjCruzaCnaesMapa(cnaesEmpresa, x.cnaesMapa),
    };
  });
  return {
    mapaAuditoria: top,
    mapaOutrosQtd: Math.max(0, arr.length - top.length),
  };
}

module.exports = {
  carregarMapa,
  resetMapaForTest,
  normalizarNcm,
  entradaPorNcm,
  carregarNcmRedutor,
  redutorPorNcm,
  rotuloRedutorNcm,
  resumirRedutorPorTopItens,
  carregarNbsRedutor,
  redutorPorNbs,
  redutorPorCodigoServico,
  rotuloRedutorNbs,
  resumirRedutorServicoPorTopItens,
  classificarNotaMercadoria,
  cnaesElegiveisFamilia,
  defaultNaoEBar,
  perfilOriginaProducaoEstabelecimento,
  empresaTemOrigemProducao,
  cnpjCruzaCnaesMapa,
  rotuloCnaesMapaHumano,
  exemplosCnaeMapaComNome,
  resolverCnaeMapaComNome,
  montarMapaAuditoriaDeProdutos,
  fatorEfetivo,
  temRedutorEfetivo,
};
