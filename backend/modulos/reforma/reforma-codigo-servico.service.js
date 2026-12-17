/**
 * NFS-e código de serviço → CNAE da nota → fator LC 214.
 * Helper reutilizável (Reforma PDF + futura Auditoria).
 *
 * @module modulos/reforma/reforma-codigo-servico
 */
const path = require('path');
const fs = require('fs');
const { classificarCnaeDigitoV2 } = require('./documento-v2/classificar-cnae-v2');
const { classificarPorEvidenciaNotaV2 } = require('./documento-v2/evidencia-art240-v2');
const { entradasFromServicoV2 } = require('../auditoria-fiscal/af-maps');
const { decryptFaturamentoRows } = require('../../utils/encryptFields');

/** Fator/perfil CNAE = catálogo v2 (não PERFIS legado). */
function classificarCnaeDigito(dig) {
  return classificarCnaeDigitoV2(dig);
}

/** Art. 240 — evidência na nota (sem motor antigo). */
function classificarPorEvidenciaNota(opts) {
  return classificarPorEvidenciaNotaV2(opts);
}

// FONTE ÚNICA do catálogo de itens, mesma pasta do mapa e do NBS.
const LC116_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'codigos_servico_lc116.json');
// Mapa serviço = só v2 (prefeitura). Flatten secoes→entradas via af-maps.
// v1 `cnae_x_codigo_servico.json` deixa de alimentar este motor.
const MAPA_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'cnae_x_codigo_servico_v2.json');
// Anexo VIII (NBS × item LC 116): mesma pasta da Auditoria.
const NBS_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'nbs_x_codigo_servico.json');

let _lc116 = null;
let _mapa = null;
let _idxCtrib = null;
let _idxItem = null;
let _nbs = null;
let _setItens = null;

/** A Lista Anexa da LC 116 vai do item 01 ao 40 — acima disso é prefixo/código municipal. */
const ITEM_MAX = 40;

// De-para do código municipal de São Paulo → item LC 116, extraído do
// Anexo 1 da IN SF/SUREM 08/2011. São Paulo é o único
// município do parque que numera por conta própria em vez de usar o item da Lista; sem
// isso, R$ 336 mil de notas paulistanas ficavam eternamente "não resolvido".
const SP_DEPARA_PATH = path.join(__dirname, '..', '..', 'data', 'auditoria_fiscal', 'V2', 'sp_codigo_municipal_x_lc116.json');
let _spDePara = null;

function getDeParaSp() {
  if (!_spDePara) {
    _spDePara = new Map();
    try {
      const j = JSON.parse(fs.readFileSync(SP_DEPARA_PATH, 'utf8'));
      for (const e of j.entradas || []) {
        _spDePara.set(String(e.codigo_municipal), e.itens_lc116 || []);
      }
    } catch (_) { /* asset ausente: segue sem o de-para, ninguém quebra */ }
  }
  return _spDePara;
}
let _idxNbsPorItem = null;
let _idxItemPorNbs = null;

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function getLc116() {
  if (!_lc116) _lc116 = JSON.parse(fs.readFileSync(LC116_PATH, 'utf8'));
  return _lc116;
}

function getMapa() {
  if (!_mapa) {
    const raw = JSON.parse(fs.readFileSync(MAPA_PATH, 'utf8'));
    _mapa = {
      tema: raw.tema || 'cnae_x_codigo_servico_v2',
      versao: raw.versao || null,
      aviso: raw.aviso || null,
      entradas: entradasFromServicoV2(raw),
      _fonte: 'cnae_x_codigo_servico_v2.json',
    };
    _idxCtrib = new Map();
    _idxItem = new Map();
    for (const e of _mapa.entradas || []) {
      if (e.cTribNac) {
        const k = onlyDigits(e.cTribNac).padStart(6, '0').slice(-6);
        if (!_idxCtrib.has(k)) _idxCtrib.set(k, []);
        _idxCtrib.get(k).push(e);
      }
      if (e.item_lc116) {
        const ik = String(e.item_lc116).trim();
        if (!_idxItem.has(ik)) _idxItem.set(ik, []);
        _idxItem.get(ik).push(e);
      }
    }
  }
  return _mapa;
}

/** Itens que existem de fato na Lista Anexa (catálogo nacional vivo). */
function itemExisteNaLista(item) {
  if (!item) return false;
  if (!_setItens) _setItens = new Set((getLc116().itens || []).map((i) => i.item_lc116));
  return _setItens.has(item);
}

/** 4 dígitos → 'NN.NN' (sem validar). */
function itemDe4Digitos(d4) {
  const item = parseInt(d4.slice(0, 2), 10);
  if (!(item > 0)) return null;
  return `${String(item).padStart(2, '0')}.${d4.slice(2, 4)}`;
}

/**
 * Normaliza código de serviço da nota → chaves canônicas.
 * Aceita: 17.01 · 1701 · 170101 · cTribNac 6 dígitos · 403 (= 04.03, item 1..9 sem o ponto).
 *
 * NÃO INVENTAR ITEM FANTASMA. Antes, qualquer código numérico virava
 * item: o `01023` de São Paulo virava "10.23" e o `901702` do SIGISS virava "90.17" —
 * itens que não existem na Lista. Isso nunca resolvia (item fantasma não está no mapa) e
 * ainda estampava no laudo e no PDF um item de lei inexistente. Agora todo item derivado é
 * conferido contra o catálogo nacional; quando não existe, tenta as leituras alternativas
 * conhecidas e, se nenhuma existir, devolve `itemLc116: null` em vez de chutar.
 *
 * A leitura alternativa dos 6 dígitos ("90" + item de 4) é o padrão do SIGISS: confirmado no
 * parque real — 901401 = 14.01 numa oficina (CNAE 4520), 901005 = 10.05 numa imobiliária
 * (6821), 901702 = 17.02 e 900802 = 08.02 num CNPJ com 8211 e 8599. Só é aceita quando o
 * item dos 2 primeiros dígitos NÃO existe e o dos 4 últimos existe.
 */
function normalizarCodigoServico(raw) {
  const s = String(raw || '').trim();
  const digits = onlyDigits(s);
  let itemLc116 = null;
  let cTribNac = null;

  const dotted = s.replace(/\s/g, '');
  if (/^\d{1,2}\.\d{2}$/.test(dotted)) {
    const [a, b] = dotted.split('.');
    itemLc116 = `${String(parseInt(a, 10)).padStart(2, '0')}.${b}`;
    cTribNac = `${itemLc116.replace('.', '')}01`;
  } else if (digits.length === 6) {
    const direto = itemDe4Digitos(digits.slice(0, 4));
    if (itemExisteNaLista(direto)) {
      itemLc116 = direto;
      cTribNac = digits;
    } else if (parseInt(digits.slice(0, 2), 10) > ITEM_MAX) {
      // Os 2 primeiros dígitos não podem ser item da Lista (que vai até o 40), então são
      // prefixo municipal: SIGISS emite 90 + item (901401 = 14.01, 900802 = 08.02).
      const alt = itemDe4Digitos(digits.slice(2));
      if (itemExisteNaLista(alt)) {
        itemLc116 = alt;
        cTribNac = `${digits.slice(2)}01`;
      }
    }
  } else if (digits.length === 4) {
    const cand = itemDe4Digitos(digits);
    if (itemExisteNaLista(cand)) {
      itemLc116 = cand;
      cTribNac = `${digits}01`;
    }
  } else if (digits.length === 5) {
    // 5 dígitos = item de 4 + desdobramento. Se os 4 últimos não formam item da Lista, o
    // código é municipal próprio (São Paulo usa 5 dígitos) e NÃO se inventa item.
    const cand = itemDe4Digitos(digits.slice(-4));
    if (itemExisteNaLista(cand)) {
      itemLc116 = cand;
      cTribNac = `${digits.slice(-4)}01`;
    }
  } else if (digits.length === 3) {
    // Item 1..9 sem o zero à esquerda e sem o ponto: 403 = 04.03, 702 = 07.02.
    // O subitem da Lista tem sempre 2 dígitos, então não há leitura alternativa;
    // ainda assim só aceita quando o item existe na Lista, para não criar item fantasma.
    const cand = `0${digits.slice(0, 1)}.${digits.slice(1, 3)}`;
    if (digits[0] !== '0' && (getLc116().itens || []).some((i) => i.item_lc116 === cand)) {
      itemLc116 = cand;
      cTribNac = `${cand.replace('.', '')}01`;
    }
  }

  if (cTribNac) {
    const cat = getLc116();
    const hit = (cat.itens || []).find((i) => i.cTribNac === cTribNac);
    if (hit) itemLc116 = hit.item_lc116 || itemLc116;
  }

  // Último recurso: de-para do município de São Paulo (código próprio de 4/5 dígitos que
  // não é item da Lista — 01023 = 07.02, 2341 = 16.01). Só entra quando a leitura padrão
  // não achou item, então não atropela nenhum código que já se explicava sozinho.
  let origemItem = itemLc116 ? 'lista_lc116' : null;
  if (!itemLc116 && (digits.length === 4 || digits.length === 5)) {
    const dp = getDeParaSp().get(digits) || getDeParaSp().get(digits.replace(/^0+/, ''));
    if (dp && dp.length === 1) {
      itemLc116 = dp[0];
      cTribNac = `${itemLc116.replace('.', '')}01`;
      origemItem = 'de_para_municipal_sp';
    }
  }

  return { cTribNac, itemLc116, raw: s, digits, origemItem };
}

/**
 * Asset NBS (Anexo VIII RTC/NFS-e nacional).
 * Carregado sob demanda. Ainda NÃO muda o cálculo do híbrido (só referência +
 * gate de conflito NBS×código). Fonte: data/auditoria_fiscal/.
 */
function getNbsMapa() {
  if (!_nbs) {
    _nbs = JSON.parse(fs.readFileSync(NBS_PATH, 'utf8'));
    _idxNbsPorItem = new Map();
    _idxItemPorNbs = new Map(); // codigo NBS → Set<item_lc116>
    for (const it of _nbs.itens || []) {
      const item = String(it.item_lc116 || '').trim();
      if (!item) continue;
      // Schema Auditoria usa descricao_item; Reforma antiga usava descricao_item_lc116_atual.
      if (!it.descricao_item_lc116_atual && it.descricao_item) {
        it.descricao_item_lc116_atual = it.descricao_item;
      }
      _idxNbsPorItem.set(item, it);
      for (const n of it.nbs || []) {
        const cod = String(n.codigo || '').trim();
        if (!cod) continue;
        // O Anexo VIII guarda o NBS pontuado (1.1402.22.00) e a NFS-e
        // nacional traz só os dígitos (114022200). Indexar as DUAS formas — senão todo
        // NBS que chega da nota real cai em "nbs_desconhecido". O formato tem 9 dígitos
        // fixos, então a chave numérica não colide.
        for (const chave of [cod, onlyDigits(cod)]) {
          if (!chave) continue;
          if (!_idxItemPorNbs.has(chave)) _idxItemPorNbs.set(chave, new Set());
          _idxItemPorNbs.get(chave).add(item);
        }
      }
    }
  }
  return _nbs;
}

/**
 * Resolve NBS + cClassTrib (Anexo VIII) a partir de um código de serviço
 * (item LC116 "17.01", cTribNac 6 dígitos, ou variantes aceitas por
 * normalizarCodigoServico). Não intersecta com CNAE da empresa — a fonte é
 * granular por item_lc116, não por cTribNac.
 *
 * Retorna null se não houver item_lc116 identificável ou se o item não
 * estiver coberto pelo asset (gap documentado, ex. 99.01).
 */
function resolverNbsPorCodigoServico(codigo) {
  const norm = normalizarCodigoServico(codigo);
  if (!norm.itemLc116) return null;
  getNbsMapa();
  const hit = _idxNbsPorItem.get(norm.itemLc116);
  if (!hit) return null;
  return {
    codigo_servico: codigo != null ? String(codigo) : null,
    cTribNac: norm.cTribNac,
    itemLc116: norm.itemLc116,
    descricaoItemAnexo: hit.descricao_item_lc116_atual || hit.descricao_item || null,
    indOp: hit.indOp || null,
    localIncidenciaIbs: hit.localIncidenciaIbs || null,
    nbs: hit.nbs || [],
    cClassTrib: hit.cClassTrib || [],
  };
}

/**
 * cruza NBS da nota com o código de serviço emitido.
 * Sem NBS → null (comportamento atual: só código→CNAE).
 * Com NBS: se o Anexo VIII aponta outro item LC 116 que o código, flagra conflito.
 * NÃO altera fator/simulação — só auditoria.
 *
 * @param {{ codigo_servico?: string|number, nbs?: string }} p
 * @returns {null|{ status:'ok'|'conflito'|'nbs_desconhecido', itemDoCodigo:string|null, itemDoNbs:string|null, nbs:string, frase:string }}
 */
function auditarNbsVsCodigo({ codigo_servico, nbs } = {}) {
  const codNbs = String(nbs || '').trim();
  if (!codNbs) return null;

  getNbsMapa();
  const itensDoNbs = _idxItemPorNbs.get(codNbs) || _idxItemPorNbs.get(onlyDigits(codNbs)) || null;
  const norm = codigo_servico != null ? normalizarCodigoServico(codigo_servico) : null;
  const itemDoCodigo = norm?.itemLc116 || null;
  const itemDoNbs = itensDoNbs ? [...itensDoNbs][0] : null;

  if (!itensDoNbs || !itensDoNbs.size) {
    return {
      status: 'nbs_desconhecido',
      itemDoCodigo,
      itemDoNbs: null,
      nbs: codNbs,
      frase: `NBS ${codNbs} não está no Anexo VIII (RTC). Conferir emissão.`,
    };
  }

  if (!itemDoCodigo) {
    return {
      status: 'ok',
      itemDoCodigo: null,
      itemDoNbs,
      nbs: codNbs,
      frase: `NBS ${codNbs} → item LC ${itemDoNbs} (sem código de serviço na nota para cruzar).`,
    };
  }

  if (itensDoNbs.has(itemDoCodigo)) {
    return {
      status: 'ok',
      itemDoCodigo,
      itemDoNbs: itemDoCodigo,
      nbs: codNbs,
      frase: `NBS ${codNbs} e código de serviço batem no item LC ${itemDoCodigo}.`,
    };
  }

  return {
    status: 'conflito',
    itemDoCodigo,
    itemDoNbs,
    nbs: codNbs,
    frase:
      `Conflito NBS × código: NBS ${codNbs} é item LC ${[...itensDoNbs].join('/')}, `
      + `mas o código da nota aponta LC ${itemDoCodigo}.`,
  };
}

function cnaesDoMapa(norm, { amploItem = false } = {}) {
  getMapa();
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
  // Preferência cTribNac específico (ex. 350101 edição vs 350102 assessoria)
  // — não misturar com item LC 116 amplo (evita ambiguidade 5812×6399 no mesmo 35.01),
 // salvo fallback `amploItem` quando o cTrib não intersecta o CNPJ (1601→160101).
  if (!amploItem && norm.cTribNac) {
    const porCtrib = _idxCtrib.get(norm.cTribNac);
    if (porCtrib && porCtrib.length) {
      add(porCtrib);
      return out;
    }
  }
  if (norm.itemLc116) add(_idxItem.get(norm.itemLc116));
  return out;
}

function intersecaoCnaes(candidatosMapa, cnaesEmpresa) {
  const emp = (cnaesEmpresa || []).map((c) => onlyDigits(c)).filter(Boolean);
  if (!emp.length || !candidatosMapa.length) return [];
  // O mapa passou a aceitar SUBCLASSE (7 dígitos) e não só classe (4).
  // A regra antiga casava sempre pelos 4 primeiros, o que anulava qualquer precisão: com
  // `7490103` (agronomia) no mapa, um CNPJ de `7490199` (outras atividades profissionais)
  // entrava do mesmo jeito. Agora prefixo longo exige casamento longo.
  const casa = (empC, mapC) => {
    if (mapC.length >= 5) return empC.startsWith(mapC);
    return empC.slice(0, mapC.length) === mapC || mapC.startsWith(empC);
  };
  const hits = [];
  for (const empC of emp) {
    for (const mapC of candidatosMapa) {
      if (casa(empC, mapC)) {
        if (!hits.includes(empC)) hits.push(empC);
        break;
      }
    }
  }
  return hits;
}

/**
 * Resolve CNAE da nota: mapa ∩ CNAEs do CNPJ.
 * Saída estável para Reforma + Auditoria futura.
 *
 * `cnaesMapa` sai sempre preenchido quando o código é reconhecido — é o que o módulo
 * Auditoria precisa para dizer “você emitiu no item X, que aponta os CNAEs A/B, e o
 * seu cadastro não tem nenhum deles”.
 *
 * `nbs` / `cClassTrib` / `descricao_servico` podem forçar art. 240 (−60%)
 * mesmo quando o CNAE resolvido seria financeiro (6622).
 *
 * @param {{ codigo_servico?: string|number, cnaesEmpresa?: string[], cnaePrincipal?: string,
 *           nbs?: string, cClassTrib?: string, descricao_servico?: string }} p
 */
function classificarNotaServico({
  codigo_servico, cnaesEmpresa, cnaePrincipal, nbs, cClassTrib, descricao_servico,
} = {}) {
  const vazio = {
    codigo_servico: codigo_servico ? String(codigo_servico) : null,
    cTribNac: null,
    itemLc116: null,
    cnaeResolvido: null,
    cnaesCandidatos: [],
    cnaesMapa: [],
    fator: null,
    perfilId: null,
    perfilNome: null,
    confianca: 'baixa',
    desempate: null,
    status: 'sem_codigo',
    temRedutor: false,
  };
  if (!codigo_servico) {
 // Só evidência FORTE (NBS / cClassTrib) sem código — texto sozinho não basta
    const soEvid = classificarPorEvidenciaNota({ nbs, cClassTrib });
    if (soEvid) {
      return {
        ...vazio,
        fator: Number(soEvid.fatorAliquota),
        perfilId: soEvid.perfilId,
        perfilNome: soEvid.perfilNome,
        confianca: soEvid.confianca,
        status: 'resolvido',
        temRedutor: true,
        origemEvidencia: soEvid.origem,
      };
    }
    return vazio;
  }

  const norm = normalizarCodigoServico(codigo_servico);
  vazio.codigo_servico = String(codigo_servico);
  vazio.cTribNac = norm.cTribNac;
  vazio.itemLc116 = norm.itemLc116;

  if (!norm.cTribNac && !norm.itemLc116) {
    return { ...vazio, status: 'sem_match' };
  }

  let candMapa = cnaesDoMapa(norm);
  let inter = intersecaoCnaes(candMapa, cnaesEmpresa);
 // Nota municipal 4 dígitos (1601) vira cTribNac sintético 160101.
  // Se esse cTrib não casa com nenhum CNAE do CNPJ, amplia para todas as
  // entradas do item LC 116 (ex. 16.01 também cobre 4923 táxi/locação c/ motorista).
  if (!inter.length && norm.cTribNac && norm.itemLc116) {
    candMapa = cnaesDoMapa(norm, { amploItem: true });
    inter = intersecaoCnaes(candMapa, cnaesEmpresa);
  }
  vazio.cnaesCandidatos = inter;
  vazio.cnaesMapa = candMapa;

  if (!inter.length) {
    // Sem CNAE no cartão: só NBS/cClassTrib (não texto) evita chute por discriminação
    const evSemCnae = classificarPorEvidenciaNota({ nbs, cClassTrib });
    if (evSemCnae) {
      return {
        ...vazio,
        status: 'resolvido',
        fator: Number(evSemCnae.fatorAliquota),
        perfilId: evSemCnae.perfilId,
        perfilNome: evSemCnae.perfilNome,
        confianca: evSemCnae.confianca,
        temRedutor: true,
        origemEvidencia: evSemCnae.origem,
      };
    }
    return { ...vazio, status: 'sem_match', confianca: 'baixa' };
  }

  const classifs = inter.map((c) => ({
    cnae: c,
    enq: classificarCnaeDigito(c),
  }));
  const fatorNorm = (enq) => {
    const f = enq?.fatorAliquota;
    if (f == null || Number.isNaN(Number(f))) return 1;
    return Number(f);
  };
  const fatores = [...new Set(classifs.map((x) => String(fatorNorm(x.enq))))];

  const empOrder = (cnaesEmpresa || []).map((c) => onlyDigits(c));
  const principal = onlyDigits(cnaePrincipal) || empOrder[0] || null;
  let desempate = null;

  if (fatores.length > 1) {
    // Fatores LC 214 diferentes entre os candidatos. O CNAE fiscal principal é a
    // atividade que a própria empresa declarou como preponderante — quando ele está
    // na interseção, usar isso é desempate declarado, não chute. Sem ele, mantém
    // `ambiguidade_fator` (não inventa fator/redutor).
    if (!principal || !inter.includes(principal)) {
      return {
        ...vazio,
        status: 'ambiguidade_fator',
        confianca: 'baixa',
        cnaeResolvido: null,
        fator: null,
        perfilId: null,
      };
    }
    desempate = 'cnae_principal';
  }

  inter.sort((a, b) => {
    const ia = empOrder.indexOf(a);
    const ib = empOrder.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
  const escolhido = desempate === 'cnae_principal' ? principal : inter[0];
  const pick = classifs.find((x) => x.cnae === escolhido) || classifs[0];
  // nao_mapeado / null → fator 1 (serviço geral sem redutor), NÃO Number(null)=0
  let fator = fatorNorm(pick.enq);
  let perfilId = pick.enq.perfilId || (fator === 1 ? 'servico_geral' : null);
  let perfilNome = pick.enq.perfilNome
    || (perfilId === 'servico_geral' ? 'Serviço em geral (sem redutor setorial)' : null);
  let confianca = inter.length === 1 ? 'alta' : 'media';
  let origemEvidencia = null;

 // Evidência na nota vence o CNAE financeiro 6622
  const ev = classificarPorEvidenciaNota({
    nbs,
    cClassTrib,
    descricao: descricao_servico,
    cnaeUsado: pick.cnae,
  });
  if (ev) {
    fator = Number(ev.fatorAliquota);
    perfilId = ev.perfilId;
    perfilNome = ev.perfilNome;
    confianca = ev.confianca;
    origemEvidencia = ev.origem;
  }

  return {
    ...vazio,
    cnaeResolvido: pick.cnae,
    fator,
    perfilId,
    perfilNome,
    confianca,
    desempate,
    status: 'resolvido',
    temRedutor: !!pick.enq.temRedutor || fator < 1,
    origemEvidencia,
  };
}

/**
 * NBS / cClassTrib / discriminação da NFS-e (quando o parser gravou).
 */
function extrairEvidenciaReformaNota(row) {
  if (!row || typeof row !== 'object') {
    return { nbs: null, cClassTrib: null, descricao_servico: '' };
  }
  const dp = row.dados_parseados && typeof row.dados_parseados === 'object'
    ? row.dados_parseados
    : {};
  const nbs = row.nbs || row.NBS || dp.nbs || dp.NBS || dp.codigoNBS || dp.codigo_nbs
    || dp.cNBS || dp.cNbs || null;
  const cClassTrib = row.cClassTrib || row.c_class_trib || dp.cClassTrib || dp.c_class_trib
    || dp.cclasstrib || dp.CClassTrib || null;
  return {
    nbs: nbs != null ? String(nbs) : null,
    cClassTrib: cClassTrib != null ? String(cClassTrib) : null,
    descricao_servico: extrairDiscriminacao(row),
  };
}

function cnaeDigitsDaEmpresa(empresa) {
  const todos = [];
  const seen = new Set();
  const add = (c) => {
    const d = String(c || '').replace(/\D/g, '').slice(0, 7);
    if (!d || seen.has(d)) return;
    seen.add(d);
    todos.push(d);
  };
  add(empresa?.cnae_fiscal || empresa?.cnae_principal);
  for (const s of empresa?.cnaes_secundarios || []) add(s.codigo || s);
  for (const a of empresa?.atividades || []) add(a.codigo);
  const principal = String(empresa?.cnae_fiscal || empresa?.cnae_principal || todos[0] || '')
    .replace(/\D/g, '')
    .slice(0, 7) || null;
  return { todos, principal };
}

function agregarReceitaServicoPorFator(rows, empresa) {
  const { todos, principal } = cnaeDigitsDaEmpresa(empresa || {});
  const byFator = new Map();
  let resolvidas = 0;
  let semCodigo = 0;
  let semMatch = 0;
  let ambiguas = 0;
  let valorResolvido = 0;
  let valorTotalServico = 0;
  const detalhes = [];

  for (const row of rows || []) {
    const orig = String(row.origem || '').toLowerCase();
    const layout = String(row.dados_parseados?.layoutDetectado || '').toLowerCase();
    const isServ = orig === 'nfse' || orig === 'sigiss' || layout.includes('nfse') || layout.includes('rps');
    const temCod = row.codigo_servico != null && String(row.codigo_servico).trim() !== '';
    if (!isServ && !temCod) continue;

    const valor = Number(row.valor_servico) || 0;
    valorTotalServico += valor;
    const evNota = extrairEvidenciaReformaNota(row);
    const cls = classificarNotaServico({
      codigo_servico: row.codigo_servico,
      cnaesEmpresa: todos,
      cnaePrincipal: principal,
      nbs: evNota.nbs,
      cClassTrib: evNota.cClassTrib,
      descricao_servico: evNota.descricao_servico,
    });
    detalhes.push({
      ...cls,
      valor,
      competencia: String(row.competencia || '').replace(/\D/g, '').slice(0, 6) || null,
      notaId: row.id != null ? row.id : null,
    });

    if (cls.status === 'sem_codigo') { semCodigo += 1; continue; }
    if (cls.status === 'sem_match') { semMatch += 1; continue; }
    if (cls.status === 'ambiguidade_fator') { ambiguas += 1; continue; }
    if (cls.status !== 'resolvido' || cls.fator == null) continue;

    resolvidas += 1;
    valorResolvido += valor;
    const k = String(Number(cls.fator));
    if (!byFator.has(k)) {
      const enq = cls.perfilId === 'intermediacao_planos_art240'
        ? (classificarPorEvidenciaNota({ cClassTrib: '011003' }) || classificarCnaeDigito(cls.cnaeResolvido))
        : classificarCnaeDigito(cls.cnaeResolvido);
      byFator.set(k, {
        fatorAliquota: Number(cls.fator),
        perfilId: cls.perfilId || enq.perfilId,
        perfilNome: cls.perfilNome || enq.perfilNome,
        baseMes: 0,
        notas: 0,
        temRedutor: cls.temRedutor,
        creditoAdquirente: enq.creditoAdquirente,
        hibridoCompetitivo: enq.hibridoCompetitivo,
        reducaoPct: enq.reducaoPct != null
          ? Number(enq.reducaoPct)
          : (Number(cls.fator) < 1 ? Math.round((1 - Number(cls.fator)) * 100) : 0),
      });
    }
    const g = byFator.get(k);
    g.baseMes = Math.round((g.baseMes + valor) * 100) / 100;
    g.notas += 1;
  }

  return {
    porFator: [...byFator.values()].sort((a, b) => Number(b.fatorAliquota) - Number(a.fatorAliquota)),
    resolvidas,
    semCodigo,
    semMatch,
    ambiguas,
    valorResolvido: Math.round(valorResolvido * 100) / 100,
    valorTotalServico: Math.round(valorTotalServico * 100) / 100,
    detalhes,
  };
}

/**
 * /agrega emissão (NFS-e) por CNAE resolvido, para exibir a
 * "% de emissão em cada atividade" no final do PDF (transparência do motor
 * código de serviço → CNAE). Recebe os `detalhes` já classificados por
 * agregarReceitaServicoPorFator — evita reclassificar/reconsultar as mesmas notas.
 *
 * Escopo padrão é a **janela RBT12** (receita do ano), não o mês. `opts.competencias`
 * é a janela usada; `opts.competencia` (legado, mês único) continua aceito.
 *
 * Bucket "não resolvido" agrupa sem_codigo / sem_match / ambiguidade_fator — nunca
 * chuta um CNAE quando o motor não conseguiu decidir. `codigos` lista os códigos de
 * serviço que caíram em cada linha (o que a Auditoria precisa mostrar ao cliente).
 *
 * @param {object[]} detalhes — cada item de agregarReceitaServicoPorFator(...).detalhes
 * @param {{ competencias?: string[], competencia?: string, escopo?: 'rbt12'|'competencia' }} [opts]
 */
function agregarReceitaServicoPorCnae(detalhes, opts = {}) {
  const byKey = new Map();
  let valorTotal = 0;
  let notasTotal = 0;

  for (const det of detalhes || []) {
    const valor = Number(det.valor) || 0;
    valorTotal += valor;
    notasTotal += 1;
    const resolvido = det.status === 'resolvido' && !!det.cnaeResolvido;
    const key = resolvido ? `cnae:${det.cnaeResolvido}` : 'nao_resolvido';
    if (!byKey.has(key)) {
      byKey.set(key, {
        cnae: resolvido ? det.cnaeResolvido : null,
        naoResolvido: !resolvido,
        perfilId: det.perfilId || null,
        perfilNome: det.perfilNome || null,
        fatorAliquota: det.fator != null ? Number(det.fator) : null,
        valor: 0,
        notas: 0,
        motivos: new Set(),
        codigos: new Set(),
        cnaesMapa: new Set(),
        produtos: new Map(),
      });
    }
    const g = byKey.get(key);
    g.valor = Math.round((g.valor + valor) * 100) / 100;
    g.notas += 1;
    if (det.codigo_servico) g.codigos.add(String(det.codigo_servico));
    // top “produtos” de serviço = código LC116 (+ item)
    const cod = det.codigo_servico ? String(det.codigo_servico).trim() : 'sem-código';
    const nomeItem = det.descricaoItemAnexo
      || (det.itemLc116 ? `item ${det.itemLc116}` : null);
    const pk = `${cod}|${nomeItem || ''}`;
    const prev = g.produtos.get(pk) || {
      ncm: cod === 'sem-código' ? null : cod,
      nome: nomeItem,
      valor: 0,
      cnaesMapa: [],
    };
    prev.valor = Math.round((prev.valor + valor) * 100) / 100;
    if (!prev.nome && nomeItem) prev.nome = nomeItem;
    if (!resolvido && (det.cnaesMapa || []).length && !(prev.cnaesMapa || []).length) {
      prev.cnaesMapa = [...det.cnaesMapa];
    }
    g.produtos.set(pk, prev);
    if (!resolvido) {
      g.motivos.add(det.status || 'sem_match');
      for (const c of det.cnaesMapa || []) g.cnaesMapa.add(c);
    }
  }

  const pct = (v) => (valorTotal > 0 ? Math.round((v / valorTotal) * 1000) / 10 : 0);
  const reformaNcm = require('./reforma-ncm.service');
 // opts.cnaesEmpresa: para cruzar mapa × CNPJ no PDF; opcional
  const cnaesEmpresa = opts.cnaesEmpresa || [];
  const porCnae = [...byKey.values()]
    .map((g) => {
      const arr = [...g.produtos.values()].sort((a, b) => b.valor - a.valor);
      const DETALHES_TOP_LIMITE = 100;
      const topItens = arr.slice(0, DETALHES_TOP_LIMITE).map((p) => ({
        ncm: p.ncm,
        nome: p.nome,
        valor: p.valor,
        pct: g.valor > 0 ? Math.round((p.valor / g.valor) * 1000) / 10 : 0,
      }));
      const resto = arr.slice(DETALHES_TOP_LIMITE);
      const mapa = g.naoResolvido
        ? reformaNcm.montarMapaAuditoriaDeProdutos(arr, {
          valorLinha: g.valor,
          cnaesEmpresa,
          limite: 8,
        })
        : { mapaAuditoria: [], mapaOutrosQtd: 0 };
      return {
        cnae: g.cnae,
        naoResolvido: g.naoResolvido,
        perfilId: g.perfilId,
        perfilNome: g.perfilNome,
        fatorAliquota: g.fatorAliquota,
        valor: g.valor,
        notas: g.notas,
        pct: pct(g.valor),
        codigos: [...g.codigos].sort(),
        motivosNaoResolvido: [...g.motivos],
        cnaesMapaNaoResolvido: [...g.cnaesMapa].sort(),
        topItens,
        itensQtd: arr.length,
        outrosQtd: resto.length,
        outrosValor: Math.round(resto.reduce((s, p) => s + p.valor, 0) * 100) / 100,
        mapaAuditoria: mapa.mapaAuditoria,
        mapaOutrosQtd: mapa.mapaOutrosQtd,
      };
    })
    .sort((a, b) => {
      if (a.naoResolvido !== b.naoResolvido) return a.naoResolvido ? 1 : -1;
      return b.valor - a.valor;
    });

  const comps = [...new Set(
    (opts.competencias || (opts.competencia ? [opts.competencia] : []))
      .map((c) => String(c || '').replace(/\D/g, '').slice(0, 6))
      .filter((c) => c.length === 6)
  )].sort();

  return {
    escopo: opts.escopo || (comps.length > 1 ? 'rbt12' : 'competencia'),
    competencias: comps,
    competenciaInicial: comps[0] || null,
    competenciaFinal: comps[comps.length - 1] || null,
 // legado (mês único) — mantido para não quebrar consumidor antigo
    competencia: comps.length === 1 ? comps[0] : null,
    valorTotal: Math.round(valorTotal * 100) / 100,
    notasTotal,
    origem: 'codigo_servico_nfse',
    porCnae,
  };
}

/**
 * Saída estável por nota para o módulo **Auditoria** (auditoria de emissão:
 * nota × código de serviço × CNAE × redutor LC 214). Não faz consulta: recebe as linhas
 * já carregadas (`carregarNotasServicoJanela`) e devolve nota a nota + a agregação.
 *
 * @param {object[]} rows — linhas de empresa_faturamento_notas já decifradas
 * @param {object} empresa — para os CNAEs do CNPJ (cnae_fiscal + secundários)
 * @param {{ competencias?: string[], escopo?: string }} [opts]
 * @returns {{
 *   notas: Array<{ notaId, competencia, codigo_servico, cTribNac, itemLc116,
 *                  cnaeResolvido, fator, perfilId, status, confianca, valor, cnaesMapa }>,
 *   porCnae: object[], totais: object,
 * }}
 */
function auditarEmissaoServico(rows, empresa, opts = {}) {
  const agg = agregarReceitaServicoPorFator(rows, empresa);
  const porCnaeAgg = agregarReceitaServicoPorCnae(agg.detalhes, opts);
  return {
    notas: (agg.detalhes || []).map((d) => ({
      notaId: d.notaId,
      competencia: d.competencia,
      codigo_servico: d.codigo_servico,
      cTribNac: d.cTribNac,
      itemLc116: d.itemLc116,
      cnaeResolvido: d.cnaeResolvido,
      fator: d.fator,
      perfilId: d.perfilId,
      status: d.status,
      confianca: d.confianca,
      desempate: d.desempate || null,
      valor: d.valor,
      cnaesMapa: d.cnaesMapa || [],
    })),
    porCnae: porCnaeAgg.porCnae,
    totais: {
      escopo: porCnaeAgg.escopo,
      competencias: porCnaeAgg.competencias,
      valorTotal: porCnaeAgg.valorTotal,
      valorResolvido: agg.valorResolvido,
      notasTotal: porCnaeAgg.notasTotal,
      resolvidas: agg.resolvidas,
      semCodigo: agg.semCodigo,
      semMatch: agg.semMatch,
      ambiguas: agg.ambiguas,
    },
  };
}

function listarCodigosServicoNaJanela(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const cod = row.codigo_servico != null ? String(row.codigo_servico).trim() : '';
    if (!cod) continue;
    const norm = normalizarCodigoServico(cod);
    const key = norm.cTribNac || norm.itemLc116 || cod;
    const cur = map.get(key) || {
      codigo_servico: cod,
      cTribNac: norm.cTribNac,
      itemLc116: norm.itemLc116,
      valor: 0,
      qtd: 0,
    };
    cur.valor += Number(row.valor_servico) || 0;
    cur.qtd += 1;
    map.set(key, cur);
  }
  return [...map.values()].map((x) => ({
    ...x,
    valor: Math.round(x.valor * 100) / 100,
  }));
}

/**
 * Extrai discriminação/descrição do serviço da nota.
 * Coluna `descricao_servico` (parser NFS-e) + campos comuns em `dados_parseados`.
 * NÃO usada para classificar CNAE — só auditoria descrição × código.
 */
function extrairDiscriminacao(row) {
  if (!row || typeof row !== 'object') return '';
  const dp = row.dados_parseados && typeof row.dados_parseados === 'object'
    ? row.dados_parseados
    : {};
  const candidatos = [
    row.descricao_servico,
    row.descricaoServico,
    dp.discriminacao,
    dp.Discriminacao,
    dp.descricaoServico,
    dp.discriminacaoServico,
    dp.descricao_servico,
    dp.xServ,
    dp.xDescServ,
    dp.Descricao,
    dp.descricao,
    dp.servico,
    dp.Servico,
  ];
  for (const c of candidatos) {
    if (c == null) continue;
    const s = String(c).replace(/\s+/g, ' ').trim();
    if (s) return s;
  }
  return '';
}

/**
 * Regras determinísticas: palavras-chave na discriminação → item LC 116 sugerido.
 * Mínimo (caso Gesso): gesso/drywall/estuque/forro/placa de gesso → 07.06.
 * Ampliar só com pares claros — nunca chute de CNAE.
 */
const REGRAS_DISCRIMINACAO_LC116 = [
  {
    id: 'acabamento_gesso',
    itemLc116Sugerido: '07.06',
    rotulo: 'acabamento / gesso / drywall',
    padroes: [
      /\bgesso\b/i,
      /\bdry[\s-]?wall\b/i,
      /\bestuque\b/i,
      /\bforro\b/i,
      /\bplaca\s+de\s+gesso\b/i,
    ],
  },
];

function sugerirItemLc116PorDiscriminacao(texto) {
  const t = String(texto || '').trim();
  if (!t) return null;
  for (const regra of REGRAS_DISCRIMINACAO_LC116) {
    if (regra.padroes.some((re) => re.test(t))) {
      return {
        id: regra.id,
        itemLc116Sugerido: regra.itemLc116Sugerido,
        rotulo: regra.rotulo,
      };
    }
  }
  return null;
}

function descricaoCurtaItemLc116(itemLc116) {
  const item = String(itemLc116 || '').trim();
  if (!item) return null;
  const hit = (getLc116().itens || []).find((i) => i.item_lc116 === item);
  if (!hit?.descricao) return null;
  const d = String(hit.descricao).replace(/\s+/g, ' ').trim();
  return d.length > 90 ? `${d.slice(0, 87)}…` : d;
}

/** Nome curto do código NFS-e (cTribNac / item LC 116) p/ PDF. */
function descricaoCodigoServico(codigo) {
  const raw = String(codigo || '').trim();
  if (!raw) return null;
  const dig = onlyDigits(raw);
  const itens = getLc116().itens || [];
  let hit = null;
  if (dig.length >= 6) {
    const k = dig.padStart(6, '0').slice(-6);
    hit = itens.find((i) => onlyDigits(i.cTribNac) === k);
  }
  if (!hit && dig.length >= 4) {
    const item = `${dig.slice(0, 2)}.${dig.slice(2, 4)}`;
    hit = itens.find((i) => i.item_lc116 === item)
      || itens.find((i) => String(i.item_lc116).replace(/\D/g, '') === dig.slice(0, 4));
  }
  if (!hit?.descricao) return null;
  const d = String(hit.descricao).replace(/\s+/g, ' ').trim();
  return d.length > 80 ? `${d.slice(0, 77)}…` : d;
}

function encurtarTexto(texto, max = 80) {
  const s = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function formatarBRL(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Auditoria discriminação × código de serviço (NFS-e).
 * Detecta quando o texto da nota sugere um item LC 116 e o código emitido é de outra família.
 * NÃO altera classificação / fator / CNAE — só agrega alertas para o PDF.
 *
 * @param {object[]} rows — linhas já decifradas (mesma janela RBT12 de serviço)
 * @returns {{
 *   alertas: Array<{ itemEmitido, itemSugerido, rotuloSugerido, qtd, valor, exemplos, codigosEmitidos }>,
 *   avisoTexto: string|null,
 *   totalNotas: number,
 *   totalValor: number,
 * }}
 */
function auditarDiscriminacaoVsCodigo(rows) {
  const byKey = new Map();
  let totalNotas = 0;
  let totalValor = 0;

  for (const row of rows || []) {
    const orig = String(row.origem || '').toLowerCase();
    const layout = String(row.dados_parseados?.layoutDetectado || '').toLowerCase();
    const isServ = orig === 'nfse' || orig === 'sigiss' || layout.includes('nfse') || layout.includes('rps');
    const temCod = row.codigo_servico != null && String(row.codigo_servico).trim() !== '';
    if (!isServ && !temCod) continue;

    const texto = extrairDiscriminacao(row);
    if (!texto) continue;

    const sugestao = sugerirItemLc116PorDiscriminacao(texto);
    if (!sugestao) continue;

    const norm = normalizarCodigoServico(row.codigo_servico);
    if (!norm.itemLc116) continue;
    if (norm.itemLc116 === sugestao.itemLc116Sugerido) continue;

    const valor = Number(row.valor_servico) || 0;
    totalNotas += 1;
    totalValor += valor;
    const key = `${norm.itemLc116}|${sugestao.itemLc116Sugerido}|${sugestao.id}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        itemEmitido: norm.itemLc116,
        itemSugerido: sugestao.itemLc116Sugerido,
        rotuloSugerido: sugestao.rotulo,
        regraId: sugestao.id,
        qtd: 0,
        valor: 0,
        exemplos: [],
        codigosEmitidos: new Set(),
      });
    }
    const g = byKey.get(key);
    g.qtd += 1;
    g.valor = Math.round((g.valor + valor) * 100) / 100;
    if (row.codigo_servico != null) g.codigosEmitidos.add(String(row.codigo_servico).trim());
    if (g.exemplos.length < 3) {
      const ex = encurtarTexto(texto, 80);
      if (ex && !g.exemplos.includes(ex)) g.exemplos.push(ex);
    }
  }

  const alertas = [...byKey.values()]
    .map((g) => ({
      itemEmitido: g.itemEmitido,
      itemSugerido: g.itemSugerido,
      rotuloSugerido: g.rotuloSugerido,
      regraId: g.regraId,
      qtd: g.qtd,
      valor: g.valor,
      exemplos: g.exemplos,
      codigosEmitidos: [...g.codigosEmitidos].sort(),
      descEmitido: descricaoCurtaItemLc116(g.itemEmitido),
      descSugerido: descricaoCurtaItemLc116(g.itemSugerido),
    }))
    .sort((a, b) => b.valor - a.valor);

  const avisoTexto = alertas.length
    ? alertas.map((a) => {
      const codTxt = a.codigosEmitidos.length
        ? a.codigosEmitidos.join('/')
        : a.itemEmitido;
      const descEm = a.descEmitido ? ` — ${a.descEmitido}` : '';
      const ex = a.exemplos.length ? ` Ex.: “${a.exemplos[0]}”` : '';
      return (
        `A discriminação de ${a.qtd} nota(s) (${formatarBRL(a.valor)}) sugere item LC 116 ${a.itemSugerido}`
        + ` (${a.rotuloSugerido}), mas a emissão usou o código ${codTxt} (item ${a.itemEmitido}${descEm}).`
        + ex
      );
    }).join(' ')
    : null;

  return {
    alertas,
    avisoTexto,
    totalNotas,
    totalValor: Math.round(totalValor * 100) / 100,
  };
}

/**
 * Carrega as NFS-e de **várias** competências (janela RBT12) numa consulta.
 * Mesmos filtros de sempre: cancelada / apenas_contabil / sentido fora.
 *
 * @param {string[]} competencias — AAAAMM
 */
async function carregarNotasServicoJanela(pool, empresaId, competencias) {
  const comps = [...new Set(
    (competencias || [])
      .map((c) => String(c || '').replace(/\D/g, '').slice(0, 6))
      .filter((c) => c.length === 6)
  )];
  if (!comps.length) return [];
  const r = await pool.query(
    `SELECT id, origem, valor_servico, codigo_servico, descricao_servico, dados_parseados, competencia
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, comps]
  );
  return decryptFaturamentoRows(r.rows || []);
}

async function carregarNotasServicoCompetencia(pool, empresaId, competencia) {
  return carregarNotasServicoJanela(pool, empresaId, [competencia]);
}

module.exports = {
  normalizarCodigoServico,
  classificarNotaServico,
  agregarReceitaServicoPorFator,
  agregarReceitaServicoPorCnae,
  auditarEmissaoServico,
  listarCodigosServicoNaJanela,
  carregarNotasServicoCompetencia,
  carregarNotasServicoJanela,
  cnaesDoMapa,
  intersecaoCnaes,
  resolverNbsPorCodigoServico,
  auditarNbsVsCodigo,
  extrairDiscriminacao,
  sugerirItemLc116PorDiscriminacao,
  auditarDiscriminacaoVsCodigo,
  descricaoCurtaItemLc116,
  descricaoCodigoServico,
  REGRAS_DISCRIMINACAO_LC116,
};
