/**
 * Carrega mapas próprios em `data/auditoria_fiscal/` (seed T-AUD-EMI1).
 * Bases novas (*_v2) ficam em `data/auditoria_fiscal/V2/`, junto das v1.
 * Nunca aponta para `reforma_tributaria/`.
 *
 * Modo `v2` (PDF Reforma / tipagem): pref pura + IBGE CONCLA v2.
 * Modo `v1` (padrão do painel AF): mapas de produção.
 * `ncm_redutor_v2` NÃO entra aqui — é redutor LC 214, não tipagem A/B/C.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

// Mapas v1 e v2 vivem juntos em `auditoria_fiscal/V2/`. A base auditada do
// motor novo fica em `V3/` e não é lida daqui.
const DATA = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2');
const DATA_V2 = DATA;

/** @type {'v1'|'v2'} */
let _modo = 'v1';
let _ncm = null;
let _ncmOrd = null;
let _ibge = null;
let _serv = null;
let _idxCtrib = null;
let _idxItem = null;
let _lc116 = null;
let _ncmUniverso = null;
let _ncmDesc = null;
let _cnaeSub = null;
let _cnaeClasse4 = null;
let _nbs = null;
let _nbsUniverso = null;
let _nbsDesc = null;
let _nbsPorItem = null;
let _anexo = null;

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function maxPref(e) {
  return Math.max(0, ...(e.ncm_prefixos || []).map((p) => onlyDigits(p).length));
}

/**
 * v2 serviço: secoes[].itens[].prefeitura → entradas { item_lc116, cTribNac, cnaes[] }.
 * União de todas as cidades em `prefeitura` (sem espelho cnaes[]).
 */
function entradasFromServicoV2(j) {
  const entradas = [];
  for (const secao of j.secoes || []) {
    for (const item of secao.itens || []) {
      const cnaes = [];
      const seen = new Set();
      const pref = item.prefeitura || {};
      for (const cidade of Object.keys(pref)) {
        for (const row of pref[cidade] || []) {
          const d = onlyDigits(row && row.cnae != null ? row.cnae : row);
          if (!d || seen.has(d)) continue;
          seen.add(d);
          cnaes.push(d);
        }
      }
      if (!cnaes.length) continue;
      const desdobros = Array.isArray(item.desdobros) ? item.desdobros : [];
      if (desdobros.length) {
        for (const d of desdobros) {
          entradas.push({
            item_lc116: item.item_lc116,
            cTribNac: d.cTribNac ? String(d.cTribNac) : null,
            cnaes: [...cnaes],
            nota: item.descricao_item || null,
            _origem: 'v2_prefeitura',
          });
        }
      } else {
        entradas.push({
          item_lc116: item.item_lc116,
          cTribNac: null,
          cnaes: [...cnaes],
          nota: item.descricao_item || null,
          _origem: 'v2_prefeitura',
        });
      }
    }
  }
  return entradas;
}

/** v2 IBGE: itens[] → por_ncm[n8] com cnaes em string (formato do motor). */
function porNcmFromIbgeV2(j) {
  const por = Object.create(null);
  for (const it of j.itens || []) {
    const n8 = onlyDigits(it.ncm);
    if (n8.length !== 8) continue;
    const cnaes = [];
    const seen = new Set();
    for (const row of it.cnaes || []) {
      const d = onlyDigits(row && row.cnae != null ? row.cnae : row);
      if (!d || seen.has(d)) continue;
      seen.add(d);
      cnaes.push(d);
    }
    if (!cnaes.length) continue;
    por[n8] = {
      cnaes,
      familias_cfop: it.familias_cfop || ['II'],
      origem: it.origem || 'ibge_v2',
    };
  }
  return por;
}

function getMapasModo() {
  return _modo;
}

/** Meta das bases ativas (smoke / PDF). */
function metaMapasAtivos() {
  getServicoMapa();
  getNcmMapa();
  return {
    modo: _modo,
    servico_tema: _serv?.tema || null,
    servico_versao: _serv?.versao || null,
    ncm_tema: _ncm?.tema || null,
    ibge_ncms: _ibge ? Object.keys(_ibge).length : 0,
  };
}

function usarMapasV2() {
  if (_modo === 'v2') return;
  _modo = 'v2';
  resetMapsForTest();
}

function usarMapasV1() {
  if (_modo === 'v1') return;
  _modo = 'v1';
  resetMapsForTest();
}

/** Instância com caches próprios; não altera o singleton usado pelo painel. */
function criarInstanciaIsolada(modo = 'v1') {
  const codigo = fs.readFileSync(__filename, 'utf8');
  const isolado = new Module(`${__filename}#${modo}-${Date.now()}-${Math.random()}`, module);
  isolado.filename = __filename;
  isolado.paths = module.paths;
  isolado._compile(codigo, __filename);
  const api = isolado.exports;
  if (modo === 'v2') api.usarMapasV2();
  else api.usarMapasV1();
  return api;
}

function getNcmMapa() {
  if (!_ncm) {
    // v2 = regras finas promovidas; v1 = legado na raiz (não apagar).
    const ncmPath = _modo === 'v2'
      ? path.join(DATA_V2, 'cnae_x_ncm_v2.json')
      : path.join(DATA, 'cnae_x_ncm.json');
    _ncm = JSON.parse(fs.readFileSync(ncmPath, 'utf8'));
    _ncmOrd = [...(_ncm.entradas || [])].sort((a, b) => maxPref(b) - maxPref(a));
    _ibge = null;
    const ibgePath = _modo === 'v2'
      ? path.join(DATA_V2, 'cnae_x_ncm_ibge_v2.json')
      : path.join(DATA, 'cnae_x_ncm_ibge.json');
    if (fs.existsSync(ibgePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(ibgePath, 'utf8'));
        _ibge = _modo === 'v2' ? porNcmFromIbgeV2(raw) : (raw.por_ncm || {});
      } catch {
        _ibge = {};
      }
    } else {
      _ibge = {};
    }
  }
  return _ncm;
}

function getServicoMapa() {
  if (!_serv) {
    if (_modo === 'v2') {
      const raw = JSON.parse(fs.readFileSync(path.join(DATA_V2, 'cnae_x_codigo_servico_v2.json'), 'utf8'));
      _serv = {
        tema: raw.tema || 'cnae_x_codigo_servico_v2',
        versao: raw.versao || null,
        aviso: raw.aviso || null,
        entradas: entradasFromServicoV2(raw),
        _fonte: 'V2/cnae_x_codigo_servico_v2.json',
      };
    } else {
      _serv = JSON.parse(fs.readFileSync(path.join(DATA, 'cnae_x_codigo_servico.json'), 'utf8'));
    }
    _idxCtrib = new Map();
    _idxItem = new Map();
    for (const e of _serv.entradas || []) {
      if (e.cTribNac) {
        const k = String(e.cTribNac);
        if (!_idxCtrib.has(k)) _idxCtrib.set(k, []);
        _idxCtrib.get(k).push(e);
      }
      if (e.item_lc116) {
        const k = String(e.item_lc116).trim();
        if (!_idxItem.has(k)) _idxItem.set(k, []);
        _idxItem.get(k).push(e);
      }
    }
  }
  return _serv;
}

function getLc116() {
  if (!_lc116) {
    _lc116 = JSON.parse(fs.readFileSync(path.join(DATA, 'codigos_servico_lc116.json'), 'utf8'));
  }
  return _lc116;
}

/** Universo oficial NCM (8 dígitos) — API Siscomex/RFB. Set para checagem de existência + descrições. */
function getNcmUniverso() {
  if (!_ncmUniverso) {
    _ncmUniverso = new Set();
    _ncmDesc = new Map();
    try {
      const filePath = _modo === 'v2'
        ? path.join(DATA_V2, 'ncm_universo_oficial_v2.json')
        : path.join(DATA, 'ncm_universo_oficial.json');
      const j = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      for (const n of j.ncms || []) {
        const d = onlyDigits(n);
        if (d.length === 8) _ncmUniverso.add(d);
      }
      const desc = j.descricoes || {};
      for (const k of Object.keys(desc)) {
        const d = onlyDigits(k);
        if (d.length === 8 && desc[k]) _ncmDesc.set(d, String(desc[k]).trim());
      }
      // v2: descrições em por_ncm[n8].descricao
      const por = j.por_ncm || {};
      for (const k of Object.keys(por)) {
        const d = onlyDigits(k);
        if (d.length !== 8 || _ncmDesc.has(d)) continue;
        const txt = por[k]?.descricao;
        if (txt) _ncmDesc.set(d, String(txt).trim());
      }
    } catch {
      /* sem universo → validador de existência fica inerte (não gera falso-positivo) */
    }
  }
  return _ncmUniverso;
}

/** Descrição oficial de um NCM 8 díg (RFB/Siscomex), ou null. */
function descricaoNcm(ncm) {
  getNcmUniverso();
  const d = onlyDigits(ncm);
  return d.length === 8 ? (_ncmDesc.get(d) || null) : null;
}

/** Catálogo IBGE de CNAE (1.332 subclasses). Indexado por subclasse (7 díg) e classe (4 díg). */
function getCnaeCatalogo() {
  if (!_cnaeSub) {
    _cnaeSub = new Map();
    _cnaeClasse4 = new Map();
    try {
      const j = JSON.parse(fs.readFileSync(path.join(DATA, 'cnae_ibge_catalogo.json'), 'utf8'));
      for (const c of j.subclasses || []) {
        const id = onlyDigits(c.id);
        const desc = String(c.descricao || '').trim();
        if (id.length === 7 && desc) _cnaeSub.set(id, desc);
        const cl4 = id.slice(0, 4);
        // primeira subclasse da classe vira rótulo representativo (classe 4 díg)
        if (cl4.length === 4 && desc && !_cnaeClasse4.has(cl4)) _cnaeClasse4.set(cl4, desc);
      }
    } catch {
      /* sem catálogo → descrição fica nula (código cru), sem quebrar */
    }
  }
  return { sub: _cnaeSub, classe4: _cnaeClasse4 };
}

/**
 * Existência do NCM na TEC oficial. Só decide para NCM completo (8 díg):
 * fora de 8 díg retorna null (não afirma inexistência → sem falso-positivo).
 * @returns {true|false|null}
 */
function ncmExiste(ncm) {
  const d = onlyDigits(ncm);
  if (d.length !== 8) return null;
  return getNcmUniverso().has(d);
}

/** Descrição do CNAE: exato por subclasse (7 díg), senão rótulo da classe (4 díg). */
function descricaoCnae(cnae) {
  const d = onlyDigits(cnae);
  if (!d) return null;
  const { sub, classe4 } = getCnaeCatalogo();
  if (d.length >= 7 && sub.has(d.slice(0, 7))) return sub.get(d.slice(0, 7));
  const cl4 = d.slice(0, 4);
  if (cl4.length === 4 && classe4.has(cl4)) return classe4.get(cl4);
  return null;
}

/**
 * NBS × código de serviço — Anexo VIII RTC v1.00.00 (RFB/Comitê Gestor).
 * Indexa por item LC 116 e monta o universo NBS + descrições.
 */
function getNbsMapa() {
  if (!_nbs) {
    _nbsUniverso = new Set();
    _nbsDesc = new Map();
    _nbsPorItem = new Map();
    try {
      _nbs = JSON.parse(fs.readFileSync(path.join(DATA, 'nbs_x_codigo_servico.json'), 'utf8'));
      for (const it of _nbs.itens || []) {
        const item = String(it.item_lc116 || '').trim();
        if (item) _nbsPorItem.set(item, it);
        for (const n of it.nbs || []) {
          const cod = String(n.codigo || '').trim();
          if (!cod) continue;
          _nbsUniverso.add(cod);
          if (n.descricao && !_nbsDesc.has(cod)) _nbsDesc.set(cod, String(n.descricao).trim());
        }
      }
    } catch {
      _nbs = { itens: [] };
    }
  }
  return _nbs;
}

/** Universo NBS (Set) — todos os códigos da planilha RTC (Anexo VIII). */
function getNbsUniverso() {
  getNbsMapa();
  return _nbsUniverso;
}

/**
 * Existência do código NBS na planilha oficial (formato #.####.##.##).
 * @returns {true|false|null} null quando o formato não é NBS (não afirma).
 */
function nbsExiste(codigo) {
  const s = String(codigo || '').trim();
  if (!/^\d\.\d{4}\.\d{2}\.\d{2}$/.test(s)) return null;
  return getNbsUniverso().has(s);
}

/** Correlação oficial de um item LC 116 → { nbs[], cClassTrib[], indOp, ... } ou null. */
function nbsPorItemLc116(itemLc116) {
  getNbsMapa();
  const k = String(itemLc116 || '').trim();
  return _nbsPorItem.get(k) || null;
}

/** Descrição oficial de um código NBS, ou null. */
function descricaoNbs(codigo) {
  getNbsMapa();
  return _nbsDesc.get(String(codigo || '').trim()) || null;
}

/**
 * Mapa CNAE → Anexo do Simples (fonte-mestre: CGSN 140 + LC 123 + Contabilizei).
 * Indexado por subclasse 7 díg e por classe 4 díg (fallback).
 */
function getAnexoMapa() {
  if (!_anexo) {
    _anexo = { sub: new Map(), classe4: new Map() };
    try {
      const j = JSON.parse(fs.readFileSync(path.join(DATA, 'cnae_simples_completo.json'), 'utf8'));
      for (const it of j.itens || []) {
        const d = onlyDigits(it.codigo);
        const reg = {
          anexos: it.anexos || [],
          fator_r: !!it.fator_r,
          permitido_simples: it.permitido_simples,
          confianca: it.confianca || null,
        };
        if (d.length === 7) {
          _anexo.sub.set(d, reg);
          const cl4 = d.slice(0, 4);
          if (!_anexo.classe4.has(cl4)) _anexo.classe4.set(cl4, reg); // 1º da classe = representativo
        }
      }
    } catch {
      /* sem mestre → anexo fica null (motor não quebra) */
    }
  }
  return _anexo;
}

/**
 * Anexo do Simples de um CNAE. Exato por subclasse (7 díg), senão pela classe (4 díg).
 * @returns {{anexos:string[], fator_r:boolean, permitido_simples:string, confianca:string}|null}
 */
function anexoSimplesDoCnae(cnae) {
  const d = onlyDigits(cnae);
  if (!d) return null;
  const { sub, classe4 } = getAnexoMapa();
  if (d.length >= 7 && sub.has(d.slice(0, 7))) return sub.get(d.slice(0, 7));
  const cl4 = d.slice(0, 4);
  return cl4.length === 4 ? (classe4.get(cl4) || null) : null;
}

function resetMapsForTest() {
  _ncm = null;
  _ncmOrd = null;
  _ibge = null;
  _serv = null;
  _idxCtrib = null;
  _idxItem = null;
  _lc116 = null;
  _ncmUniverso = null;
  _ncmDesc = null;
  _cnaeSub = null;
  _cnaeClasse4 = null;
  _nbs = null;
  _nbsUniverso = null;
  _nbsDesc = null;
  _nbsPorItem = null;
  _anexo = null;
  // _modo permanece (só limpa cache)
}

function entradaPorNcm(ncm, opts = {}) {
  getNcmMapa();
  const d = onlyDigits(ncm);
  if (!d) return null;
  const familia = opts.familia || null;
  const casaFam = (e) => {
    if (!familia || !e?.familias_cfop?.length) return true;
    return e.familias_cfop.includes(familia);
  };
  const candidatos = [];
  for (const e of _ncmOrd || []) {
    let best = 0;
    for (const pref of e.ncm_prefixos || []) {
      const p = onlyDigits(pref);
      if (p && d.startsWith(p) && p.length > best) best = p.length;
    }
    if (best > 0 && casaFam(e)) candidatos.push({ len: best, prio: 0, e });
  }
  const n8 = d.length >= 8 ? d.slice(0, 8) : d.padStart(8, '0');
  const row = _ibge?.[n8];
  if (row?.cnaes?.length) {
    const ibge = {
      id: `ibge_ncm_${n8}`,
      ncm_prefixos: [n8],
      cnaes: row.cnaes,
      familias_cfop: row.familias_cfop || ['II'],
      _origem: 'ibge_satelite',
    };
    if (casaFam(ibge)) candidatos.push({ len: 8, prio: 1, e: ibge });
  }
  if (!candidatos.length) return null;
  candidatos.sort((a, b) => (b.len - a.len) || (a.prio - b.prio));
  return candidatos[0].e;
}

function cnaesCasaPrefixo(cnae, prefixos) {
  const dig = onlyDigits(cnae);
  if (!dig) return false;
  return (prefixos || []).some((p) => {
    const pd = onlyDigits(p);
    return pd && dig.startsWith(pd);
  });
}

function intersecaoNcm(cnaesEmpresa, entrada) {
  if (!entrada) return [];
  return (cnaesEmpresa || [])
    .map(onlyDigits)
    .filter(Boolean)
    .filter((c) => cnaesCasaPrefixo(c, entrada.cnaes || []));
}

function normalizarCodigoServico(codigo) {
  const s = String(codigo || '').trim();
  const digits = onlyDigits(s);
  let cTribNac = null;
  let itemLc116 = null;

  if (/^\d{2}\.\d{2}$/.test(s)) {
    itemLc116 = s;
    cTribNac = `${s.replace('.', '')}01`;
  } else if (digits.length === 6) {
    cTribNac = digits;
    const hit = (getLc116().itens || []).find((i) => i.cTribNac === cTribNac);
    if (hit) itemLc116 = hit.item_lc116;
    else {
      const d4 = digits.slice(0, 4);
      itemLc116 = `${d4.slice(0, 2)}.${d4.slice(2, 4)}`;
    }
  } else if (digits.length === 4) {
    itemLc116 = `${digits.slice(0, 2)}.${digits.slice(2, 4)}`;
    cTribNac = `${digits}01`;
  } else if (digits.length === 5) {
    const d4 = digits.slice(-4);
    itemLc116 = `${d4.slice(0, 2)}.${d4.slice(2, 4)}`;
    cTribNac = `${d4}01`;
  } else if (digits.length === 3) {
    const cand = `0${digits.slice(0, 1)}.${digits.slice(1, 3)}`;
    if ((getLc116().itens || []).some((i) => i.item_lc116 === cand)) {
      itemLc116 = cand;
      cTribNac = `${cand.replace('.', '')}01`;
    }
  }

  if (cTribNac) {
    const hit = (getLc116().itens || []).find((i) => i.cTribNac === cTribNac);
    if (hit) itemLc116 = hit.item_lc116 || itemLc116;
  }
  return { cTribNac, itemLc116, raw: s, digits };
}

function cnaesDoMapaServico(norm, { amploItem = false } = {}) {
  getServicoMapa();
  const out = [];
  const seen = new Set();
  const add = (lista) => {
    for (const e of lista || []) {
      for (const c of e.cnaes || []) {
        const d = onlyDigits(c);
        if (!d || seen.has(d)) continue;
        seen.add(d);
        out.push(d);
      }
    }
  };
  if (!amploItem && norm.cTribNac) {
    const por = _idxCtrib.get(norm.cTribNac);
    if (por?.length) {
      add(por);
      return out;
    }
  }
  if (norm.itemLc116) add(_idxItem.get(norm.itemLc116));
  return out;
}

/**
 * T-AUD-C12 — índice reverso: quais itens da LC 116 os CNAEs do cartão habilitam.
 * Usado para separar "código errado na nota" (a empresa TEM a atividade, emitiu no
 * item errado) de "CNAE faltando no CNPJ" (a atividade é real e não está registrada).
 *
 * @param {string[]} cnaesEmpresa
 * @returns {string[]} itens LC 116 (ex.: ['10.05', '17.12'])
 */
function itensLc116DoCnae(cnaesEmpresa) {
  getServicoMapa();
  const emp = (cnaesEmpresa || []).map(onlyDigits).filter(Boolean);
  if (!emp.length) return [];
  const out = [];
  for (const e of _serv.entradas || []) {
    if (!e.item_lc116) continue;
    const cn = (e.cnaes || []).map(onlyDigits).filter(Boolean);
    if (!cn.length) continue;
    if (intersecaoServico(cn, emp).length && !out.includes(e.item_lc116)) {
      out.push(e.item_lc116);
    }
  }
  return out;
}

/** Descrição oficial do item da lista anexa da LC 116. */
function descricaoItemLc116(itemLc116) {
  const alvo = String(itemLc116 || '').trim();
  if (!alvo) return null;
  const j = getLc116();
  const hit = (j.itens || []).find((i) => String(i.item_lc116 || '').trim() === alvo);
  return hit?.descricao || null;
}

/** CNAEs que um item da LC 116 exige (do mapa). */
function cnaesDoItemLc116(itemLc116) {
  getServicoMapa();
  const lista = _idxItem.get(String(itemLc116 || '').trim()) || [];
  const out = [];
  for (const e of lista) {
    for (const c of e.cnaes || []) {
      const d = onlyDigits(c);
      if (d && !out.includes(d)) out.push(d);
    }
  }
  return out;
}

function intersecaoServico(candidatosMapa, cnaesEmpresa) {
  const emp = (cnaesEmpresa || []).map(onlyDigits).filter(Boolean);
  if (!emp.length || !candidatosMapa.length) return [];
  const hits = [];
  for (const empC of emp) {
    for (const mapC of candidatosMapa) {
      if (empC === mapC || empC.startsWith(mapC) || mapC.startsWith(empC.slice(0, Math.min(4, empC.length)))) {
        if (!hits.includes(empC)) hits.push(empC);
      }
    }
  }
  return hits;
}

module.exports = {
  DATA,
  onlyDigits,
  getMapasModo,
  metaMapasAtivos,
  usarMapasV1,
  usarMapasV2,
  getNcmMapa,
  getServicoMapa,
  getLc116,
  getNcmUniverso,
  getCnaeCatalogo,
  ncmExiste,
  descricaoNcm,
  descricaoCnae,
  getNbsMapa,
  getNbsUniverso,
  nbsExiste,
  nbsPorItemLc116,
  descricaoNbs,
  getAnexoMapa,
  anexoSimplesDoCnae,
  resetMapsForTest,
  entradaPorNcm,
  intersecaoNcm,
  cnaesCasaPrefixo,
  normalizarCodigoServico,
  cnaesDoMapaServico,
  intersecaoServico,
  itensLc116DoCnae,
  descricaoItemLc116,
  cnaesDoItemLc116,
  entradasFromServicoV2,
  porNcmFromIbgeV2,
  criarInstanciaIsolada,
};
