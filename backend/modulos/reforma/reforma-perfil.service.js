/**
 * Perfil B2B / crédito ao adquirente — derivado das notas de faturamento.
 *
 * % B2B (CNPJ) ≠ % que credita: adm. pública, imunes e não-contribuintes
 * são PJ mas tipicamente não aproveitam crédito (LC 214 arts. 9º, 26, 47, 370).
 * Catálogo nome: data/reforma_tributaria/nao_credita.json.
 * On-miss CNPJ: natureza jurídica via BrasilAPI.
 * LTDA/SA no nome + naturezas grupo 2 → credita art. 47.
 *
 * @module modulos/reforma/reforma-perfil
 */
const path = require('path');
const fs = require('fs');
const { decryptFaturamentoRows } = require('../../utils/encryptFields');
const receitaService = require('../../services/receita.service');
const cnpjConsultaCache = require('./cnpj-consulta-cache.service');

const DOC_LEN_CPF = 11;
const DOC_LEN_CNPJ = 14;
const CATALOGO_PATH = path.join(__dirname, '..', '..', 'data', 'reforma_tributaria', 'nao_credita.json');
const NATUREZA_PATH = path.join(__dirname, '..', '..', 'data', 'reforma_tributaria', 'natureza_juridica_credito.json');
const FETCH_CONCURRENCY = 5;

let _catalogo = null;
function getCatalogoNaoCredita() {
  if (_catalogo) return _catalogo;
  _catalogo = JSON.parse(fs.readFileSync(CATALOGO_PATH, 'utf8'));
  return _catalogo;
}

let _naturezaMap = null;
function getMapaNaturezaCredito() {
  if (_naturezaMap) return _naturezaMap;
  const raw = JSON.parse(fs.readFileSync(NATUREZA_PATH, 'utf8'));
  const map = new Map();
  for (const e of raw.entradas || []) {
    const cod = Number(e.codigo);
    if (!Number.isFinite(cod)) continue;
    map.set(cod, e);
  }
  _naturezaMap = map;
  return _naturezaMap;
}

/** Normaliza nome: sem acento, maiúsculas, só letras/números/espaço. */
function normalizarNome(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensDe(norm) {
  return norm ? norm.split(' ').filter(Boolean) : [];
}

/**
 * @param {string} normNome
 * @param {{ modo: string, match: string, exceto_seguido_de?: string[] }} padrao
 */
function matchPadrao(normNome, padrao) {
  const alvo = normalizarNome(padrao.match);
  if (!alvo || !normNome) return false;
  const modo = padrao.modo || 'token';
  const toks = tokensDe(normNome);
  const alvoToks = tokensDe(alvo);

  if (modo === 'frase' && alvoToks.length >= 2) {
    for (let i = 0; i <= toks.length - alvoToks.length; i++) {
      if (alvoToks.every((t, j) => toks[i + j] === t)) return true;
    }
    return false;
  }

  // token / abreviação (também frase de 1 palavra)
  const idxs = [];
  toks.forEach((t, i) => {
    if (t === alvoToks[0] || t === alvo) idxs.push(i);
  });
  if (!idxs.length) return false;

  const exceto = (padrao.exceto_seguido_de || []).map((e) => normalizarNome(e));
  if (!exceto.length) return true;
  return idxs.some((i) => {
    const next = toks[i + 1];
    return !next || !exceto.includes(next);
  });
}

function categoriaCasa(cat, normNome) {
  const pads = cat.padroes || [];
  for (const p of pads) {
    if (matchPadrao(normNome, p)) return true;
  }
  return false;
}

function resultadoDeEntradaNatureza(e) {
  if (e.status === 'credita') {
    return {
      credita: true,
      status: 'credita',
      motivo: e.motivo || `natureza_${e.codigo}`,
      label: 'indício de crédito (natureza empresarial)',
      confianca: 'provavel',
      artigos: Array.isArray(e.artigos) && e.artigos.length ? e.artigos : ['47'],
      categoriaId: `natureza_${e.codigo}`,
      codigoNatureza: Number(e.codigo),
    };
  }
  const status = e.status === 'incerto' ? 'incerto' : 'nao_credita';
  return {
    credita: false,
    status,
    motivo: e.motivo || `natureza_${e.codigo}`,
    label: status === 'incerto'
      ? `incerto — conferir (natureza ${e.codigo})`
      : `provavelmente não credita (natureza ${e.codigo})`,
    confianca: 'provavel',
    artigos: Array.isArray(e.artigos) ? e.artigos : [],
    categoriaId: `natureza_${e.codigo}`,
    codigoNatureza: Number(e.codigo),
  };
}

/**
 * Classifica só pelo código de natureza jurídica (RFB/IBGE).
 * Códigos ausentes do mapa → null.
 * @param {number|string} codigo
 * @returns {object|null}
 */
function classificarCreditoPorNatureza(codigo) {
  const cod = Number(String(codigo ?? '').replace(/\D/g, ''));
  if (!Number.isFinite(cod) || cod <= 0) return null;
  const e = getMapaNaturezaCredito().get(cod);
  if (!e) return null;
  return resultadoDeEntradaNatureza(e);
}

/** Tipo societário no nome (após catálogo não-credita). Preferir token isolado / fim. */
function detectarTipoEmpresarialNoNome(normNome) {
  const norm = String(normNome || '').trim();
  if (!norm) return false;
  const toks = tokensDe(norm);
  if (!toks.length) return false;

  if (norm.includes('SOCIEDADE ANONIMA') || norm.includes('SOCIEDADE LIMITADA')) return true;
  if (norm.includes('EMPRESARIO INDIVIDUAL')) return true;

  for (let i = 0; i < toks.length - 1; i++) {
    if (toks[i] === 'S' && toks[i + 1] === 'A') return true;
  }

  const last = toks[toks.length - 1];
  if (['LTDA', 'LTD', 'EIRELI', 'MEI', 'EPP', 'SA', 'ME'].includes(last)) return true;

  // LTDA / EIRELI isolados em qualquer posição (razão comum)
  if (toks.includes('LTDA') || toks.includes('LTD') || toks.includes('EIRELI')) return true;

  return false;
}

function resultadoCreditaNomeEmpresarial() {
  return {
    credita: true,
    status: 'credita',
    motivo: 'tipo_societario_nome',
    label: 'indício de crédito (LTDA/SA/ME no nome)',
    confianca: 'provavel',
    artigos: ['47'],
    categoriaId: 'tipo_societario_nome',
  };
}

function resultadoIncertoSemNatureza(motivo, label) {
  return {
    credita: false,
    status: 'incerto',
    motivo: motivo || 'sem_classificacao',
    label: label || 'incerto — conferir',
    confianca: 'baixa',
    artigos: [],
    categoriaId: 'incerto_sem_natureza',
  };
}

function resultadoAguardaNatureza() {
  return {
    ...resultadoIncertoSemNatureza('aguarda_natureza', 'incerto — conferir'),
    precisaNatureza: true,
  };
}

/**
 * Classifica se o tomador provavelmente credita IBS/CBS.
 * Ordem: CPF → catálogo nome → tokens LTDA/SA → natureza → incerto (nunca “não encontrado” no PDF).
 * @param {string} nome
 * @param {number} docLen
 * @param {{ codigoNatureza?: number|string|null, naturezaConsultada?: boolean }} [opts]
 */
function classificarCreditoTomador(nome, docLen, opts = {}) {
  const n = String(nome || '').trim();
  const len = Number(docLen) || 0;

  if (len === DOC_LEN_CPF || (len > 0 && len !== DOC_LEN_CNPJ)) {
    return {
      credita: false,
      status: 'nao_credita',
      motivo: 'consumidor_final',
      label: 'não credita (pessoa física)',
      confianca: 'provavel',
      artigos: [],
      categoriaId: 'consumidor_final',
    };
  }
  if (len !== DOC_LEN_CNPJ && !n) {
    return {
      credita: false,
      status: 'nao_credita',
      motivo: 'sem_tomador',
      label: 'não credita (sem destinatário)',
      confianca: 'provavel',
      artigos: [],
      categoriaId: 'sem_tomador',
    };
  }

  const norm = normalizarNome(n);
  const cat = getCatalogoNaoCredita();
  const cats = [...(cat.categorias || [])].sort((a, b) => {
    const rank = (s) => (s === 'incerto' ? 0 : s === 'nao_credita' ? 1 : 2);
    const d = rank(a.status) - rank(b.status);
    if (d !== 0) return d;
    return (a.prioridade || 999) - (b.prioridade || 999);
  });

  for (const c of cats) {
    if (!categoriaCasa(c, norm)) continue;
    if (c.status === 'incerto') {
      return {
        credita: false,
        status: 'incerto',
        motivo: c.motivo || c.id,
        label: c.label || 'incerto — conferir com o cliente',
        confianca: 'provavel',
        artigos: c.artigos || [],
        categoriaId: c.id,
      };
    }
    if (c.status === 'nao_credita') {
      return {
        credita: false,
        status: 'nao_credita',
        motivo: c.motivo || c.id,
        label: c.label || 'provavelmente não credita',
        confianca: 'provavel',
        artigos: c.artigos || [],
        categoriaId: c.id,
      };
    }
  }

  if (detectarTipoEmpresarialNoNome(norm)) {
    return resultadoCreditaNomeEmpresarial();
  }

  if (opts.codigoNatureza != null && opts.codigoNatureza !== '') {
    const porNat = classificarCreditoPorNatureza(opts.codigoNatureza);
    if (porNat) return porNat;
    return resultadoIncertoSemNatureza(
      'natureza_nao_mapeada',
      'incerto — conferir (natureza não mapeada)',
    );
  }

  if (opts.naturezaConsultada === true) {
    return resultadoIncertoSemNatureza(
      'consulta_cnpj_sem_natureza',
      'incerto — conferir (consulta CNPJ)',
    );
  }

  if (len === DOC_LEN_CNPJ) {
    return resultadoAguardaNatureza();
  }

  return {
    credita: false,
    status: 'nao_credita',
    motivo: 'indefinido',
    label: 'não classificado — tratar como sem crédito',
    confianca: 'provavel',
    artigos: [],
    categoriaId: null,
  };
}

/**
 * Consulta completa o bastante para não reconsultar na próxima PDF:
 * MEI/Simples explícito ou forma LP/LR/imune na RFB.
 */
function regimeConsultaCompleta(entry) {
  if (!entry || entry.ok === false) return false;
  if (entry.opcaoMei === true || entry.opcaoSimples === true) return true;
  const raw = textoRegimeReceita(entry.regimeRaw);
  if (!raw) return false;
  const low = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /presumido|lucro\s*real|\breal\b|\bmei\b|simples|imune|isento/.test(low);
}

/**
 * Consulta CNPJ: memória → banco → BrasilAPI.
 * Cache incompleto (sem Simples/MEI/forma): tenta API de novo; se vier melhor, atualiza e mantém;
 * se a API falhar, reusa o que já estava no banco.
 * @param {string} cnpj14
 * @param {Map} cache
 * @param {import('pg').Pool|null} [pool]
 */
async function obterNaturezaCnpj(cnpj14, cache, pool = null) {
  const dig = String(cnpj14 || '').replace(/\D/g, '');
  if (dig.length !== DOC_LEN_CNPJ) return null;
  if (cache.has(dig) && cache.get(dig).regimeResolved) return cache.get(dig);

  let fromDb = null;
  if (pool) {
    fromDb = await cnpjConsultaCache.ler(pool, dig);
    if (fromDb && regimeConsultaCompleta(fromDb)) {
      cache.set(dig, fromDb);
      return fromDb;
    }
  }

  try {
    const data = await receitaService.consultarCnpj(dig);
    const codigo = data?.codigo_natureza_juridica != null
      ? Number(data.codigo_natureza_juridica)
      : null;
    const entry = {
      codigo: Number.isFinite(codigo) && codigo > 0 ? codigo : null,
      ok: true,
      regimeResolved: true,
      fromDb: false,
      opcaoSimples: truthyOpcaoReceita(data?.opcao_pelo_simples),
      opcaoMei: truthyOpcaoReceita(data?.opcao_pelo_mei),
      regimeRaw: data?.regime_tributario ?? null,
    };
    cache.set(dig, entry);
    if (pool) await cnpjConsultaCache.gravar(pool, dig, entry);
    return entry;
  } catch (err) {
    console.warn('[reforma-perfil] natureza CNPJ falhou', dig, err?.message || err);
    if (fromDb) {
      cache.set(dig, { ...fromDb, regimeResolved: true });
      return fromDb;
    }
    const entry = {
      codigo: null,
      ok: false,
      regimeResolved: true,
      fromDb: false,
      opcaoSimples: null,
      opcaoMei: null,
      regimeRaw: null,
    };
    cache.set(dig, entry);
    return entry;
  }
}

function truthyOpcaoReceita(v) {
  if (v === true || v === 1 || v === '1') return true;
  if (v === false || v === 0 || v === '0') return false;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (['true', 'sim', 's', 'yes'].includes(s)) return true;
    if (['false', 'nao', 'n', 'no'].includes(s)) return false;
  }
  return null;
}

/**
 * BrasilAPI devolve regime_tributario como array:
 * [{ ano, forma_de_tributacao: "LUCRO PRESUMIDO", ... }, ...]
 * (string/legado também aceito).
 */
function textoRegimeReceita(regimeRaw) {
  if (regimeRaw == null) return '';
  if (Array.isArray(regimeRaw)) {
    if (!regimeRaw.length) return '';
    const comForma = regimeRaw
      .map((x) => (x && typeof x === 'object' ? x : null))
      .filter((x) => x && x.forma_de_tributacao);
    if (comForma.length) {
      comForma.sort((a, b) => (Number(b.ano) || 0) - (Number(a.ano) || 0));
      return String(comForma[0].forma_de_tributacao || '');
    }
    return regimeRaw.map((x) => (typeof x === 'string' ? x : '')).filter(Boolean).join(' ');
  }
  if (typeof regimeRaw === 'object' && regimeRaw.forma_de_tributacao) {
    return String(regimeRaw.forma_de_tributacao);
  }
  return String(regimeRaw || '');
}

const REGIME_NAO_CONSULTADO = 'não conseguido consultar';

/**
 * Regime do fornecedor — BrasilAPI: opção Simples/MEI + forma_de_tributacao.
 * Sem detalhe / falha → “não conseguido consultar”, mas conta como `fora` no crédito
 * (não exclui da estimativa; Simples/MEI conhecidos continuam fora do crédito).
 */
function classificarRegimeFornecedor(opts = {}) {
  const docLen = Number(opts.docLen) || 0;
  if (docLen === DOC_LEN_CPF) {
    return { regimeId: 'pf', regimeLabel: 'PF', regimeTom: 'pf' };
  }
  if (docLen !== DOC_LEN_CNPJ) {
    return { regimeId: 'sem_doc', regimeLabel: '—', regimeTom: 'incerto' };
  }
  if (opts.regimeConsultado === false) {
    return { regimeId: 'incerto', regimeLabel: REGIME_NAO_CONSULTADO, regimeTom: 'fora' };
  }

  const opcaoMei = opts.opcaoMei;
  const opcaoSimples = opts.opcaoSimples;
  if (opcaoMei === true) {
    return { regimeId: 'mei', regimeLabel: 'MEI', regimeTom: 'mei' };
  }
  if (opcaoSimples === true) {
    return { regimeId: 'simples', regimeLabel: 'Simples', regimeTom: 'simples' };
  }

  const raw = textoRegimeReceita(opts.regimeRaw);
  const low = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (low) {
    if (/\bmei\b/.test(low)) {
      return { regimeId: 'mei', regimeLabel: 'MEI', regimeTom: 'mei' };
    }
    if (/simples/.test(low)) {
      return { regimeId: 'simples', regimeLabel: 'Simples', regimeTom: 'simples' };
    }
    if (/presumido/.test(low)) {
      return { regimeId: 'lucro_presumido', regimeLabel: 'Lucro Presumido', regimeTom: 'fora' };
    }
    if (/lucro\s*real|\breal\b/.test(low)) {
      return { regimeId: 'lucro_real', regimeLabel: 'Lucro Real', regimeTom: 'fora' };
    }
    if (/imune|isento/.test(low)) {
      return { regimeId: 'imune_isento', regimeLabel: raw.trim() || 'Imune/Isento', regimeTom: 'fora' };
    }
  }

  // Sem forma / falha / fora do SN sem detalhe → entra no crédito como fora
  return {
    regimeId: opts.ok === false ? 'incerto' : 'fora_simples',
    regimeLabel: REGIME_NAO_CONSULTADO,
    regimeTom: 'fora',
  };
}

function regimeDoCache(doc, cache) {
  if (!cache) return { regimeConsultado: false };
  const dig = String(doc || '').replace(/\D/g, '');
  if (!cache.has(dig)) return { regimeConsultado: false };
  const e = cache.get(dig);
  return {
    regimeConsultado: true,
    ok: e.ok !== false,
    opcaoSimples: e.opcaoSimples,
    opcaoMei: e.opcaoMei,
    regimeRaw: e.regimeRaw,
  };
}

async function preencherCacheNaturezas(cnpjs, cache, pool = null) {
  const pendentes = [...new Set(cnpjs)]
    .map((c) => String(c || '').replace(/\D/g, ''))
    .filter((c) => {
      if (c.length !== DOC_LEN_CNPJ) return false;
      if (!cache.has(c)) return true;
      return !cache.get(c).regimeResolved;
    });
  for (let i = 0; i < pendentes.length; i += FETCH_CONCURRENCY) {
    const batch = pendentes.slice(i, i + FETCH_CONCURRENCY);
    await Promise.all(batch.map((c) => obterNaturezaCnpj(c, cache, pool)));
  }
}

function codigoNaturezaDoCache(doc, cache) {
  if (!cache) return null;
  const dig = String(doc || '').replace(/\D/g, '');
  const e = cache.get(dig);
  return e?.codigo != null ? e.codigo : null;
}

function naturezaConsultadaNoCache(doc, cache) {
  if (!cache) return false;
  const dig = String(doc || '').replace(/\D/g, '');
  return cache.has(dig);
}

function precisaConsultaNatureza(cls) {
  return !!(cls && (cls.precisaNatureza === true || cls.motivo === 'aguarda_natureza'));
}

function fmtCnpj(d) {
  const s = String(d || '').replace(/\D/g, '');
  if (s.length !== 14) return s || '—';
  return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
}

async function carregarNotasTomadores(pool, empresaId, opts = {}) {
  const meses = opts.meses ?? null;
  const comps = (opts.competencias || [])
    .map((c) => String(c || '').replace(/\D/g, '').slice(0, 6))
    .filter((c) => c.length === 6);
  const params = [empresaId];
  let filtroExtra = '';
  if (comps.length) {
    filtroExtra = `AND competencia = ANY($2::text[])`;
    params.push(comps);
  } else if (meses && meses > 0) {
    filtroExtra = `AND COALESCE(data_competencia, criado_em::date) >= (CURRENT_DATE - ($2::text || ' months')::interval)`;
    params.push(String(meses));
  }
  const r = await pool.query(
    `SELECT tomador_doc, tomador_nome, valor_servico, origem, dados_parseados, competencia
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(sentido, 'emitida') = 'emitida'
        ${filtroExtra}`,
    params
  );
  return decryptFaturamentoRows(r.rows || []);
}

/**
 * @param {import('pg').Pool} pool
 * @param {number} empresaId
 * @param {{ meses?: number|null, competencias?: string[], naturezaCache?: Map, consultarNatureza?: boolean }} [opts]
 */
async function calcularPerfilTomadores(pool, empresaId, opts = {}) {
  const rows = await carregarNotasTomadores(pool, empresaId, opts);
  const cache = opts.naturezaCache || new Map();
  const consultar = opts.consultarNatureza !== false;

  if (consultar) {
    const miss = [];
    for (const row of rows) {
      const doc = String(row.tomador_doc || '').replace(/\D/g, '');
      if (doc.length !== DOC_LEN_CNPJ) continue;
      const sync = classificarCreditoTomador(row.tomador_nome, DOC_LEN_CNPJ);
      if (precisaConsultaNatureza(sync)) miss.push(doc);
    }
    await preencherCacheNaturezas(miss, cache, pool);
  }

  let notasTotal = 0;
  let pj = 0;
  let pf = 0;
  let semTomador = 0;
  let valorTotal = 0;
  let valorPj = 0;
  let valorPf = 0;
  let valorSemTomador = 0;
  let valorCredita = 0;
  let valorNaoCredita = 0;
  let valorIncerto = 0;
  let valorGoverno = 0;
  let valorImune = 0;
  let valorNaoContribuinte = 0;

  for (const row of rows) {
    const valor = Number(row.valor_servico) || 0;
    const doc = String(row.tomador_doc || '').replace(/\D/g, '');
    const docLen = doc.length;
    notasTotal += 1;
    valorTotal += valor;
    if (docLen === DOC_LEN_CNPJ) {
      pj += 1;
      valorPj += valor;
    } else if (docLen === DOC_LEN_CPF) {
      pf += 1;
      valorPf += valor;
    } else {
      semTomador += 1;
      valorSemTomador += valor;
    }
    const cls = classificarCreditoTomador(row.tomador_nome, docLen, {
      codigoNatureza: codigoNaturezaDoCache(doc, cache),
      naturezaConsultada: naturezaConsultadaNoCache(doc, cache),
    });
    if (cls.credita) {
      valorCredita += valor;
    } else {
      valorNaoCredita += valor;
      if (cls.status === 'incerto') valorIncerto += valor;
      if (cls.motivo === 'adm_publica' || cls.motivo === 'governo') valorGoverno += valor;
      else if (cls.motivo === 'imune_sem_fins' || cls.motivo === 'imune_isento') valorImune += valor;
      else if (cls.motivo === 'nao_contribuinte') valorNaoContribuinte += valor;
    }
  }

  const valorB2C = valorPf + valorSemTomador;
  let percB2Bderivado = null;
  let percCredita = null;
  if (notasTotal >= 1 && valorTotal > 0) {
    percB2Bderivado = Math.round((valorPj / valorTotal) * 100);
    percCredita = Math.round((valorCredita / valorTotal) * 100);
  } else if (notasTotal >= 1) {
    percB2Bderivado = Math.round((pj / notasTotal) * 100);
    percCredita = 0;
  }

  const round2 = (n) => Math.round(n * 100) / 100;
  return {
    notasTotal,
    notasPJ: pj,
    notasPF: pf,
    notasSemTomador: semTomador,
    notasClassificaveis: notasTotal,
    valorTotal: round2(valorTotal),
    valorPJ: round2(valorPj),
    valorPF: round2(valorPf),
    valorSemTomador: round2(valorSemTomador),
    valorB2C: round2(valorB2C),
    valorCredita: round2(valorCredita),
    valorNaoCredita: round2(valorNaoCredita),
    valorIncerto: round2(valorIncerto),
    valorGoverno: round2(valorGoverno),
    valorImune: round2(valorImune),
    valorNaoContribuinte: round2(valorNaoContribuinte),
    percB2Bderivado,
    percCredita,
    metodo: 'valor_todas_notas_ativas',
    metodoCredito: 'catalogo_nome_ltda_mais_natureza_cnpj',
    naturezaCache: cache,
  };
}

function resolverPercB2B(cfg, perfil) {
  const manual = cfg?.perc_b2b_manual === true;
  if (manual && cfg?.perc_b2b != null) {
    return {
      percB2B: Number(cfg.perc_b2b),
      percB2BOrigem: 'manual',
    };
  }
  if (perfil.percB2Bderivado != null && (perfil.valorTotal > 0 || perfil.notasTotal > 0)) {
    return {
      percB2B: perfil.percB2Bderivado,
      percB2BOrigem: 'notas',
    };
  }
  if (cfg?.perc_b2b != null) {
    return {
      percB2B: Number(cfg.perc_b2b),
      percB2BOrigem: 'config',
    };
  }
  return {
    percB2B: null,
    percB2BOrigem: 'padrao',
  };
}

/** % receita para tomadores que provavelmente creditam (tese do híbrido). */
function resolverPercCredita(perfil) {
  if (perfil?.percCredita != null) {
    return {
      percCredita: Number(perfil.percCredita),
      percCreditaOrigem: 'notas',
    };
  }
  return { percCredita: null, percCreditaOrigem: 'padrao' };
}

/**
 * Rótulo quando a nota não traz nome/CPF (comum em NFC-e/SAT de balcão).
 */
function rotuloTomadorSemIdentificacao(t, familia) {
  const docLen = String(t.doc || '').replace(/\D/g, '').length;
  if (t.nome && String(t.nome).trim()) return String(t.nome).trim();
  if (docLen === DOC_LEN_CPF) return 'Cliente PF';
  if (docLen === DOC_LEN_CNPJ) return 'Cliente PJ';

  const cupons = Number(t.nfceSat) || 0;
  const nfe = Number(t.nfe) || 0;
  const varias = (Number(t.notas) || 0) > 1;
  const pareceCupom = familia === 'venda' && cupons > 0 && cupons >= nfe;

  if (pareceCupom) {
    return varias
      ? 'Cupom sem identificação (várias NFC-e)'
      : 'Cupom sem identificação';
  }
  return varias ? 'Cliente sem documento (várias notas)' : 'Cliente sem documento';
}

/**
 * Monta item de tomador classificado (PDF / testes).
 * @param {object} t
 * @param {string} familia
 * @param {{ codigoNatureza?: number|string|null }} [opts]
 */
function montarItemTomador(t, familia, opts = {}) {
  const docLen = String(t.doc || '').replace(/\D/g, '').length;
  const cls = classificarCreditoTomador(t.nome, docLen, {
    codigoNatureza: opts.codigoNatureza ?? t.codigoNatureza,
    naturezaConsultada: opts.naturezaConsultada === true,
  });
  let labelCredito = 'não toma crédito';
  if (cls.credita) labelCredito = 'possível tomador de crédito';
  else if (cls.status === 'incerto') labelCredito = 'incerto — conferir';
  const confiancaCredito = (cls.credita && Number(t.notas) <= 2) ? 'baixa' : cls.confianca;
  return {
    nome: rotuloTomadorSemIdentificacao(t, familia),
    doc: t.doc || null,
    docFmt: docLen === DOC_LEN_CNPJ ? fmtCnpj(t.doc) : (docLen === DOC_LEN_CPF ? 'CPF' : '—'),
    valor: Math.round(t.valor * 100) / 100,
    notas: t.notas,
    familia,
    credita: cls.credita,
    statusCredito: cls.status,
    motivoCredito: cls.motivo,
    labelCredito,
    confiancaCredito,
    artigosCredito: cls.artigos,
    categoriaCredito: cls.categoriaId,
    codigoNatureza: cls.codigoNatureza != null ? cls.codigoNatureza : (opts.codigoNatureza ?? null),
    precisaNatureza: !!cls.precisaNatureza,
  };
}

/**
 * Ranking top N por **quantidade de notas** (empate: valor).
 * Não prioriza quem credita — badge fica em cada linha.
 */
function rankearTomadoresParaPdf(map, familia, limit = 10, naturezaCache = null) {
  const lim = Math.max(1, Number(limit) || 10);
  return [...map.values()]
    .sort((a, b) => b.notas - a.notas || b.valor - a.valor)
    .slice(0, lim)
    .map((t) => montarItemTomador(t, familia, {
      codigoNatureza: codigoNaturezaDoCache(t.doc, naturezaCache),
      naturezaConsultada: naturezaConsultadaNoCache(t.doc, naturezaCache),
    }));
}

async function enriquecerItensComNatureza(itens, cache, pool = null) {
  if (!itens?.length) return;
  const miss = [];
  for (const t of itens) {
    if (!t.precisaNatureza && t.motivoCredito !== 'aguarda_natureza') continue;
    const doc = String(t.doc || '').replace(/\D/g, '');
    if (doc.length === DOC_LEN_CNPJ) miss.push(doc);
  }
  await preencherCacheNaturezas(miss, cache, pool);
  for (let i = 0; i < itens.length; i++) {
    const t = itens[i];
    if (!t.precisaNatureza && t.motivoCredito !== 'aguarda_natureza') continue;
    const doc = String(t.doc || '').replace(/\D/g, '');
    itens[i] = montarItemTomador({
      nome: t.nome,
      doc: t.doc,
      valor: t.valor,
      notas: t.notas,
      nfceSat: t.nfceSat,
      nfe: t.nfe,
    }, t.familia, {
      codigoNatureza: codigoNaturezaDoCache(doc, cache),
      naturezaConsultada: naturezaConsultadaNoCache(doc, cache),
    });
  }
}

/**
 * Tomadores na **mesma janela** do RBT12 (top por qtd de notas).
 * Passar `opts.competencias` = `rbt.janela`. Sem filtro = histórico todo (evitar no PDF).
 * @returns {{ venda: object[], servico: object[], mistos: boolean, somaCredita: number, janela: string[]|null }}
 */
async function listarTopTomadores(pool, empresaId, limit = 10, opts = {}) {
  const rows = await carregarNotasTomadores(pool, empresaId, opts);
  const cache = opts.naturezaCache || new Map();
  const consultar = opts.consultarNatureza !== false;
  const maps = { venda: new Map(), servico: new Map() };

  for (const row of rows) {
    const fam = familiaTomadorNota(row);
    const doc = String(row.tomador_doc || '').replace(/\D/g, '');
    const nome = row.tomador_nome ? String(row.tomador_nome).trim() : null;
    const key = doc || `nome:${(nome || '').toUpperCase()}` || `id:${maps[fam].size}`;
    const cur = maps[fam].get(key) || {
      nome: null,
      doc,
      valor: 0,
      notas: 0,
      familia: fam,
      nfceSat: 0,
      nfe: 0,
    };
    cur.valor += Number(row.valor_servico) || 0;
    cur.notas += 1;
    if (nome) cur.nome = nome;
    const orig = String(row.origem || '').toLowerCase();
    if (orig === 'nfce' || orig === 'sat') cur.nfceSat += 1;
    else if (orig === 'nfe') cur.nfe += 1;
    maps[fam].set(key, cur);
  }

  const lim = Math.max(1, Number(limit) || 10);
  const venda = rankearTomadoresParaPdf(maps.venda, 'venda', lim, cache);
  const servico = rankearTomadoresParaPdf(maps.servico, 'servico', lim, cache);
  if (consultar) {
    await enriquecerItensComNatureza(venda, cache, pool);
    await enriquecerItensComNatureza(servico, cache, pool);
  }
  const somaCredita = Math.round(
    [...venda, ...servico]
      .filter((t) => t.credita)
      .reduce((s, t) => s + (Number(t.valor) || 0), 0) * 100
  ) / 100;
  const janela = Array.isArray(opts.competencias) && opts.competencias.length
    ? opts.competencias.map((c) => String(c))
    : null;
  return {
    venda,
    servico,
    mistos: venda.length > 0 && servico.length > 0,
    somaCredita,
    janela,
    naturezaCache: cache,
  };
}

/** Venda (NF-e/NFC-e/SAT) × serviço (NFS-e / SIGISS). */
function familiaTomadorNota(row) {
  const orig = String(row?.origem || '').toLowerCase();
  if (orig === 'nfe' || orig === 'nfce' || orig === 'sat') return 'venda';
  const layout = String(row?.dados_parseados?.layoutDetectado || '').toLowerCase();
  if (layout === 'nfe' || layout === 'nfce' || layout === 'sat' || layout === 'cfe') return 'venda';
  return 'servico';
}

/**
 * Prestador/emitente da nota tomada (fornecedor) — colunas de tabela guardam o tomador (= empresa).
 */
function extrairFornecedorDaNota(row) {
  const dp = row?.dados_parseados && typeof row.dados_parseados === 'object'
    ? row.dados_parseados
    : {};
  const doc = String(
    row?.prestador_doc
    || dp.cnpjPrestador
    || dp.prestador_doc
    || dp.prestadorDoc
    || dp.cnpjEmitente
    || ''
  ).replace(/\D/g, '');
  const nomeRaw = row?.prestador_nome
    || dp.razaoPrestador
    || dp.prestador_nome
    || dp.prestadorNome
    || dp.xNome
    || null;
  const nome = nomeRaw ? String(nomeRaw).trim() : null;
  return { doc, nome };
}

function rotuloFornecedorSemIdentificacao(t) {
  const docLen = String(t.doc || '').replace(/\D/g, '').length;
  if (t.nome && String(t.nome).trim()) return String(t.nome).trim();
  if (docLen === DOC_LEN_CPF) return 'Fornecedor PF';
  if (docLen === DOC_LEN_CNPJ) return 'Fornecedor PJ';
  const varias = (Number(t.notas) || 0) > 1;
  return varias ? 'Fornecedor sem documento (várias notas)' : 'Fornecedor sem documento';
}

function montarItemFornecedor(t, familia, opts = {}) {
  const docLen = String(t.doc || '').replace(/\D/g, '').length;
  const reg = classificarRegimeFornecedor({
    docLen,
    opcaoMei: opts.opcaoMei ?? t.opcaoMei,
    opcaoSimples: opts.opcaoSimples ?? t.opcaoSimples,
    regimeRaw: opts.regimeRaw ?? t.regimeRaw,
    regimeConsultado: opts.regimeConsultado != null
      ? opts.regimeConsultado
      : (t.regimeConsultado != null ? t.regimeConsultado : false),
    ok: opts.ok ?? t.ok,
  });
  return {
    nome: rotuloFornecedorSemIdentificacao(t),
    doc: t.doc || null,
    docFmt: docLen === DOC_LEN_CNPJ ? fmtCnpj(t.doc) : (docLen === DOC_LEN_CPF ? 'CPF' : '—'),
    valor: Math.round((Number(t.valor) || 0) * 100) / 100,
    notas: t.notas,
    familia,
    regimeId: reg.regimeId,
    regimeLabel: reg.regimeLabel,
    regimeTom: reg.regimeTom,
  };
}

function rankearFornecedoresParaPdf(map, familia, limit = 10, regimeCache = null) {
  const lim = Math.max(1, Number(limit) || 10);
  return [...map.values()]
    .sort((a, b) => b.notas - a.notas || b.valor - a.valor)
    .slice(0, lim)
    .map((t) => {
      const fromCache = regimeDoCache(t.doc, regimeCache);
      return montarItemFornecedor(t, familia, fromCache);
    });
}

async function enriquecerFornecedoresComRegime(itens, cache, pool = null) {
  if (!itens?.length) return;
  const miss = [];
  for (const t of itens) {
    const doc = String(t.doc || '').replace(/\D/g, '');
    if (doc.length === DOC_LEN_CNPJ) miss.push(doc);
  }
  await preencherCacheNaturezas(miss, cache, pool);
  for (let i = 0; i < itens.length; i++) {
    const t = itens[i];
    itens[i] = montarItemFornecedor({
      nome: t.nome,
      doc: t.doc,
      valor: t.valor,
      notas: t.notas,
    }, t.familia, regimeDoCache(t.doc, cache));
  }
}

async function carregarNotasFornecedores(pool, empresaId, opts = {}) {
  const meses = opts.meses ?? null;
  const comps = (opts.competencias || [])
    .map((c) => String(c || '').replace(/\D/g, '').slice(0, 6))
    .filter((c) => c.length === 6);
  const params = [empresaId];
  let filtroExtra = '';
  if (comps.length) {
    filtroExtra = `AND competencia = ANY($2::text[])`;
    params.push(comps);
  } else if (meses && meses > 0) {
    filtroExtra = `AND COALESCE(data_competencia, criado_em::date) >= (CURRENT_DATE - ($2::text || ' months')::interval)`;
    params.push(String(meses));
  }
  const r = await pool.query(
    `SELECT valor_servico, valor_receita, origem, dados_parseados, competencia
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(sentido, 'emitida') = 'tomada'
        ${filtroExtra}`,
    params
  );
  return decryptFaturamentoRows(r.rows || []);
}

/**
 * Fornecedores (notas tomadas) na mesma janela RBT12 — top N por qtd de notas.
 * Regime via CNPJ (BrasilAPI), mesmo cache de natureza dos tomadores.
 * @returns {{ compra: object[], servico: object[], mistos: boolean, janela: string[]|null }}
 */
async function listarTopFornecedores(pool, empresaId, limit = 10, opts = {}) {
  const rows = await carregarNotasFornecedores(pool, empresaId, opts);
  const cache = opts.naturezaCache || new Map();
  const consultar = opts.consultarRegime !== false;
  const maps = { compra: new Map(), servico: new Map() };

  for (const row of rows) {
    const famTom = familiaTomadorNota(row);
    const fam = famTom === 'venda' ? 'compra' : 'servico';
    const { doc, nome } = extrairFornecedorDaNota(row);
    const key = doc || `nome:${(nome || '').toUpperCase()}` || `id:${maps[fam].size}`;
    const cur = maps[fam].get(key) || {
      nome: null,
      doc,
      valor: 0,
      notas: 0,
      familia: fam,
    };
    const valor = Number(row.valor_servico) || Number(row.valor_receita) || 0;
    cur.valor += valor;
    cur.notas += 1;
    if (nome) cur.nome = nome;
    maps[fam].set(key, cur);
  }

  const lim = Math.max(1, Number(limit) || 10);
  const compra = rankearFornecedoresParaPdf(maps.compra, 'compra', lim, cache);
  const servico = rankearFornecedoresParaPdf(maps.servico, 'servico', lim, cache);
  if (consultar) {
    await enriquecerFornecedoresComRegime(compra, cache, pool);
    await enriquecerFornecedoresComRegime(servico, cache, pool);
  }
  const janela = Array.isArray(opts.competencias) && opts.competencias.length
    ? opts.competencias.map((c) => String(c))
    : null;
  return {
    compra,
    servico,
    mistos: compra.length > 0 && servico.length > 0,
    janela,
    naturezaCache: cache,
  };
}

/**
 * Estimativa de crédito IBS/CBS nas compras (notas tomadas) — fornecedores fora do Simples.
 * Compra 12m (janela RBT12) × alíquota do cronograma (fator 1). Simples/MEI não entram (crédito limitado).
 * @returns {Promise<object>}
 */
/** Anexo representativo do Simples por família da nota (compra = I, serviço = III). */
const ANEXO_SIMPLES_POR_FAMILIA = { compra: 'I', servico: 'III' };

/**
 * % do valor da nota que vira crédito quando o fornecedor é optante do Simples.
 *
 * LC 214/2025, art. 47, §§ 3º e 9º, II + LC 123/2006, art. 23, § 1º-A: o adquirente do
 * regime regular credita o IBS/CBS "em montante equivalente ao devido por meio desse regime" —
 * não a alíquota de referência. Como a faixa do fornecedor não é conhecida (só virá no
 * destaque da nota, art. 23, § 2º), usa-se a **faixa 1** como representativa, mesma premissa
 * já adotada em `reparticao_das`. Na transição, a parcela creditável acompanha o cronograma:
 * PIS/COFINS vira CBS de uma vez; ICMS/ISS vira IBS na proporção do `ibs_fator` do ano.
 */
function percentualCreditoSimplesPorAno(familia) {
  const reformaSim = require('./reforma-simulacao.service');
  const params = reformaSim.getParams();
  const anexo = ANEXO_SIMPLES_POR_FAMILIA[familia] || 'I';
  const tab = reformaSim.getSimplesTabela();
  const anexoObj = (tab.anexos || []).find((a) => a.anexo === anexo);
  const faixa1 = anexoObj?.faixas?.[0];
  if (!faixa1) return { anexo, faixa: null, aliquotaFaixa1: 0, porAno: {} };
  const aliqFaixa1 = Number(
    String(faixa1.aliquota_nominal).replace(/\./g, '').replace(',', '.').replace('%', '')
  ) || 0;
  const rep = (params.reparticao_das || {})[anexo] || {};
  const pisCofins = Number(rep.pis_cofins) || 0;
  const icmsIss = (Number(rep.icms) || 0) + (Number(rep.iss) || 0);
  const porAno = {};
  for (const [ano, c] of Object.entries(params.cronograma || {})) {
    if (!c?.simples_pode_optar_efeito) continue;
    const parteCbs = (Number(c.cbs_fator) || 0) * pisCofins;
    const parteIbs = (Number(c.ibs_fator) || 0) * icmsIss;
    porAno[Number(ano)] = Math.round(aliqFaixa1 * ((parteCbs + parteIbs) / 100) * 100) / 100;
  }
  return { anexo, faixa: faixa1.faixa ?? 1, aliquotaFaixa1: aliqFaixa1, porAno };
}

async function estimarCreditoTomadoCompras(pool, empresaId, opts = {}) {
  const reformaSim = require('./reforma-simulacao.service');
  const rows = await carregarNotasFornecedores(pool, empresaId, opts);
  const cache = opts.naturezaCache || new Map();
  const consultar = opts.consultarRegime !== false;
  const map = new Map();

  const porCompetencia = new Map();
  const porFamilia = { compra: { valor: 0, notas: 0 }, servico: { valor: 0, notas: 0 } };

  for (const row of rows) {
    const famTom = familiaTomadorNota(row);
    const fam = famTom === 'venda' ? 'compra' : 'servico';
    const { doc, nome } = extrairFornecedorDaNota(row);
    const key = doc || `nome:${(nome || '').toUpperCase()}` || `id:${map.size}`;
    const cur = map.get(key) || {
      nome: null,
      doc,
      valor: 0,
      notas: 0,
      familia: fam,
    };
    const valor = Number(row.valor_servico) || Number(row.valor_receita) || 0;
    cur.valor += valor;
    cur.notas += 1;
    if (nome) cur.nome = nome;
    if (fam === 'compra') cur.familia = 'compra';
    map.set(key, cur);

    const comp = String(row.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (comp.length === 6) {
      const c = porCompetencia.get(comp) || { competencia: comp, valor: 0, notas: 0 };
      c.valor += valor;
      c.notas += 1;
      porCompetencia.set(comp, c);
    }
    porFamilia[fam].valor += valor;
    porFamilia[fam].notas += 1;
  }

  let todos = [...map.values()]
    .sort((a, b) => b.valor - a.valor || b.notas - a.notas)
    .map((t) => montarItemFornecedor(t, t.familia, regimeDoCache(t.doc, cache)));

  if (consultar && todos.length) {
    await enriquecerFornecedoresComRegime(todos, cache, pool);
  }

  const rates = reformaSim.aliquotasIbsCbsPorAno({ fatorAliquota: 1 });
  // Base projetável: regime regular identificado ou incerto. Imune/isento não entra
  // nem no teto; Simples/MEI exige o valor efetivamente devido no regime.
  const creditaveis = todos.filter((t) =>
    t.regimeTom === 'fora' && t.regimeId !== 'imune_isento'
  );
  const lim = opts.limit == null
    ? creditaveis.length
    : Math.max(1, Number(opts.limit) || creditaveis.length);
  const outrosValor = lim < creditaveis.length
    ? creditaveis.slice(lim).reduce((s, t) => s + (Number(t.valor) || 0), 0)
    : 0;
  const top = creditaveis.slice(0, lim || creditaveis.length);

  const montarLinha = (f) => {
    const compra = Math.round((Number(f.valor) || 0) * 100) / 100;
    const creditos = {};
    const porAno = rates.map((r) => {
      const v = Math.round(compra * (r.ratePct / 100) * 100) / 100;
      creditos[r.ano] = v;
      return { ano: r.ano, ratePct: r.ratePct, valor: v };
    });
    return {
      nome: f.nome,
      doc: f.doc,
      docFmt: f.docFmt,
      regimeId: f.regimeId,
      regimeLabel: f.regimeLabel,
      regimeTom: f.regimeTom,
      compra12m: compra,
      notas: f.notas,
      familia: f.familia,
      porAno,
      creditos,
    };
  };

  const linhas = top.map(montarLinha);
  if (outrosValor > 0.005) {
    linhas.push(montarLinha({
      nome: `Demais fornecedores fora do Simples (${creditaveis.length - lim})`,
      doc: null,
      docFmt: '—',
      regimeId: 'fora_simples',
      regimeLabel: 'Presumido/Real',
      regimeTom: 'fora',
      valor: outrosValor,
      notas: creditaveis.slice(lim).reduce((s, t) => s + (Number(t.notas) || 0), 0),
      familia: 'compra',
    }));
  }

  const creditoPorAno = {};
  const totais = rates.map((r) => {
    const valor = Math.round(
      linhas.reduce((s, l) => s + (Number(l.creditos[r.ano]) || 0), 0) * 100
    ) / 100;
    creditoPorAno[r.ano] = valor;
    return {
      ano: r.ano,
      ratePct: r.ratePct,
      valor,
      mediaMensal: Math.round((valor / 12) * 100) / 100,
    };
  });

  const paramsCredito = reformaSim.getParams().credito_compras_estimativa || {};
  const pesoIncerto = Math.min(1, Math.max(0,
    Number(paramsCredito.peso_fornecedor_incerto_provavel ?? 0.5)
  ));
  const valorConfirmado = creditaveis
    .filter((t) => ['lucro_real', 'lucro_presumido'].includes(t.regimeId))
    .reduce((s, t) => s + (Number(t.valor) || 0), 0);
  const valorIncerto = creditaveis
    .filter((t) => ['incerto', 'fora_simples'].includes(t.regimeId))
    .reduce((s, t) => s + (Number(t.valor) || 0), 0);
  const basesCenario = {
    conservador: valorConfirmado,
    provavel: valorConfirmado + (valorIncerto * pesoIncerto),
    potencial: valorConfirmado + valorIncerto,
  };
  // Crédito nas compras de optante do Simples (LC 214 art. 47 §§ 3º e 9º II;
  // LC 123 art. 23 § 1º-A). Fornecedor identificado → entra nos três cenários.
  // MEI fica fora por falta de base de cálculo: o § 2º do art. 23 ancora a alíquota do
  // crédito nos Anexos I a V, e o MEI não é tributado por eles — recolhe IBS/CBS em
  // valores fixos do Anexo VII (art. 18-A § 3º, IV, "b" e V, "d"). Não confundir com o
  // art. 23 § 4º, I, que afasta o crédito por valor fixo apenas em relação ao ICMS.
  const simplesPorFamilia = { compra: 0, servico: 0 };
  for (const t of todos) {
    if (t.regimeTom !== 'simples') continue;
    const fam = t.familia === 'compra' ? 'compra' : 'servico';
    simplesPorFamilia[fam] += Number(t.valor) || 0;
  }
  const pctSimples = {
    compra: percentualCreditoSimplesPorAno('compra'),
    servico: percentualCreditoSimplesPorAno('servico'),
  };
  const creditoSimplesPorAno = {};
  for (const r of rates) {
    creditoSimplesPorAno[r.ano] = Math.round(
      (simplesPorFamilia.compra * ((pctSimples.compra.porAno[r.ano] || 0) / 100)
        + simplesPorFamilia.servico * ((pctSimples.servico.porAno[r.ano] || 0) / 100)) * 100
    ) / 100;
    creditoPorAno[r.ano] = Math.round((creditoPorAno[r.ano] + creditoSimplesPorAno[r.ano]) * 100) / 100;
  }
  for (const t of totais) {
    t.valor = Math.round((t.valor + (creditoSimplesPorAno[t.ano] || 0)) * 100) / 100;
    t.mediaMensal = Math.round((t.valor / 12) * 100) / 100;
  }
  const baseSimples12m = Math.round((simplesPorFamilia.compra + simplesPorFamilia.servico) * 100) / 100;
  const qtdSimples = todos.filter((t) => t.regimeTom === 'simples').length;
  if (baseSimples12m > 0.005) {
    linhas.push({
      nome: `Fornecedores do Simples Nacional (${qtdSimples})`,
      doc: null,
      docFmt: '—',
      regimeId: 'simples',
      regimeLabel: 'Simples',
      regimeTom: 'simples',
      compra12m: baseSimples12m,
      notas: todos.filter((t) => t.regimeTom === 'simples').reduce((s, t) => s + (Number(t.notas) || 0), 0),
      familia: 'compra',
      creditoProprio: true,
      porAno: rates.map((r) => ({ ano: r.ano, ratePct: r.ratePct, valor: creditoSimplesPorAno[r.ano] || 0 })),
      creditos: { ...creditoSimplesPorAno },
    });
  }

  const cenariosCredito = {};
  for (const [chave, base] of Object.entries(basesCenario)) {
    const porAno = {};
    for (const r of rates) {
      porAno[r.ano] = Math.round(
        (base * (r.ratePct / 100) + (creditoSimplesPorAno[r.ano] || 0)) * 100
      ) / 100;
    }
    cenariosCredito[chave] = {
      chave,
      baseCompra12m: Math.round(base * 100) / 100,
      baseSimples12m,
      creditoSimplesPorAno,
      creditoPorAno: porAno,
    };
  }

  const janela = Array.isArray(opts.competencias) && opts.competencias.length
    ? opts.competencias.map((c) => String(c))
    : null;

  const porRegime = { fora: 0, simples: 0, mei: 0, imune_isento: 0, pf: 0 };
  for (const t of todos) {
    const k = t.regimeId === 'imune_isento' ? 'imune_isento' : (porRegime[t.regimeTom] != null ? t.regimeTom : 'fora');
    porRegime[k] += Number(t.valor) || 0;
  }
  const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;

  return {
    linhas,
    totais,
    creditoPorAno,
    cenariosCredito,
    /** Agregado das notas de entrada da janela — alimenta o bloco C0N (sem query nova). */
    entradas: {
      total12m: arred(rows.reduce((s, r) => s + (Number(r.valor_servico) || Number(r.valor_receita) || 0), 0)),
      notas: rows.length,
      porCompetencia: [...porCompetencia.values()].sort((a, b) => a.competencia.localeCompare(b.competencia))
        .map((c) => ({ ...c, valor: arred(c.valor) })),
      porFamilia: {
        compra: { ...porFamilia.compra, valor: arred(porFamilia.compra.valor) },
        servico: { ...porFamilia.servico, valor: arred(porFamilia.servico.valor) },
      },
      porRegime: Object.fromEntries(Object.entries(porRegime).map(([k, v]) => [k, arred(v)])),
    },
    creditoSimples: {
      base12m: baseSimples12m,
      qtdFornecedores: qtdSimples,
      creditoPorAno: creditoSimplesPorAno,
      premissa: pctSimples,
    },
    metodologia: {
      versao: paramsCredito.versao || '2026.08-v1',
      pesoFornecedorIncertoProvavel: pesoIncerto,
      valorConfirmado12m: Math.round(valorConfirmado * 100) / 100,
      valorIncerto12m: Math.round(valorIncerto * 100) / 100,
      fonte: 'notas_tomadas_rbt12_sem_destaque_fiscal_confirmado',
    },
    rates,
    totalCompra12m: Math.round(linhas.reduce((s, l) => s + (Number(l.compra12m) || 0), 0) * 100) / 100,
    qtdFornecedoresCreditaveis: creditaveis.length,
    qtdFornecedoresTotal: todos.length,
    qtdSimplesMei: todos.filter((t) => t.regimeTom === 'simples' || t.regimeTom === 'mei').length,
    semNotas: rows.length === 0,
    temCredito: linhas.length > 0 && totais.some((t) => t.valor > 0),
    janela,
    naturezaCache: cache,
  };
}

function anexoDoCadastro(empresa) {
  const lista = anexosDoCadastro(empresa);
  return lista[0] || null;
}

function anexosDoCadastro(empresa) {
  const lista = empresa?.anexos_simples_efetivos?.length
    ? empresa.anexos_simples_efetivos
    : empresa?.anexos_simples_manual;
  if (!Array.isArray(lista) || !lista.length) return [];
  const out = [];
  for (const raw of lista) {
    const s = String(raw).replace(/[^IVX]/gi, '').toUpperCase();
    if (['I', 'II', 'III', 'IV', 'V'].includes(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

module.exports = {
  calcularPerfilTomadores,
  classificarCreditoTomador,
  classificarCreditoPorNatureza,
  listarTopTomadores,
  listarTopFornecedores,
  estimarCreditoTomadoCompras,
  percentualCreditoSimplesPorAno,
  rankearTomadoresParaPdf,
  rankearFornecedoresParaPdf,
  montarItemTomador,
  montarItemFornecedor,
  classificarRegimeFornecedor,
  textoRegimeReceita,
  rotuloTomadorSemIdentificacao,
  rotuloFornecedorSemIdentificacao,
  extrairFornecedorDaNota,
  familiaTomadorNota,
  resolverPercB2B,
  resolverPercCredita,
  anexoDoCadastro,
  anexosDoCadastro,
  getCatalogoNaoCredita,
  getMapaNaturezaCredito,
  obterNaturezaCnpj,
  detectarTipoEmpresarialNoNome,
  normalizarNome,
  REGIME_NAO_CONSULTADO,
  regimeConsultaCompleta,
};
