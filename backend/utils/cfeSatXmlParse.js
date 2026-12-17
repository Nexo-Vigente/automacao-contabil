/**
 * Parser de CF-e SAT (modelo 59) — cupom fiscal eletrônico (varejo / comércio).
 * Layout típico: <CFe><infCFe Id="CFe…">…</infCFe></CFe>
 * Saída compatível com parseNfeMercadoriaXml / faturamento (valor_servico = vCFe).
 */

const { parseDate, parseMoney, competenciaFromDate } = require('./nfseXmlParse');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function stripNs(xml) {
  return String(xml || '')
    .replace(/(<\/?)([a-zA-Z0-9_-]+):/g, '$1')
    .replace(/xmlns[^=]*="[^"]*"/g, '');
}

function tagValue(xml, names) {
  const list = Array.isArray(names) ? names : [names];
  for (const name of list) {
    const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i');
    const m = xml.match(re);
    if (m && m[1] != null) {
      const v = m[1].trim().replace(/<!\[CDATA\[([\s\S]*?)\]\]>/i, '$1').trim();
      if (v) return v;
    }
  }
  return null;
}

function bloco(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'i'));
  return m ? m[0] : '';
}

/**
 * Cancelamento de CF-e SAT (`<CFeCanc>` / arquivo ADC…).
 * A chave a cancelar está em `chCanc` (cupom original), não no Id do cancelamento.
 * Também lê vCFe / dEmi / nCFe do próprio XML do cancel (preview mostra o valor).
 */
function detectarCfeCancEmBloco(blocoRaw) {
  const s = String(blocoRaw || '');
  if (!/<(?:\w+:)?CFeCanc\b/i.test(s) && !/\bchCanc\s*=/i.test(s) && !/<(?:\w+:)?chCanc\b/i.test(s)) {
    return null;
  }

  const xml = stripNs(s);
  let chCanc = null;
  const attr = s.match(/\bchCanc\s*=\s*["'](?:CFe)?(\d{44})["']/i);
  if (attr) chCanc = attr[1];
  if (!chCanc) {
    const tag = onlyDigits((s.match(/<(?:\w+:)?chCanc[^>]*>([\s\S]*?)<\//i) || [])[1] || '');
    const digits = tag.replace(/^CFe/i, '');
    if (digits.length === 44) chCanc = digits;
  }

  const idCanc = (s.match(/Id\s*=\s*["']CFe(\d{44})["']/i) || [])[1] || null;
  const ide = bloco(xml, 'ide') || xml;
  const total = bloco(xml, 'total') || xml;
  const dataEmissao = parseDate(tagValue(ide, ['dEmi', 'dhEmi']));
  const valorCFe =
    parseMoney(tagValue(total, 'vCFe')) ??
    parseMoney(tagValue(xml, 'vCFe')) ??
    null;

  return {
    chCanc: chCanc && chCanc.length === 44 ? chCanc : null,
    chaveCancDoc: idCanc,
    valorCFe: valorCFe != null && valorCFe > 0 ? valorCFe : null,
    numeroCFe: tagValue(ide, 'nCFe') || null,
    dataEmissao: dataEmissao || null,
    competencia: competenciaFromDate(dataEmissao) || null,
    xml: s,
  };
}

/**
 * Parte LoteCFeCanc / vários `<CFeCanc>` no mesmo XML (oficial 1–50).
 * @returns {string[]}
 */
function extrairBlocosCfeCanc(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') return [];
  const xml = stripNs(xmlRaw);
  const out = [];
  const re = /<CFeCanc\b[\s\S]*?<\/CFeCanc>/gi;
  let m;
  while ((m = re.exec(xml))) out.push(m[0]);
  if (out.length) return out;
  // Envelope sem wrapper repetido — 1 bloco = arquivo inteiro
  if (/<(?:\w+:)?CFeCanc\b/i.test(xmlRaw) || /\bchCanc\s*=/i.test(xmlRaw)) {
    return [xmlRaw];
  }
  return [];
}

/**
 * Todos os cancelamentos SAT do arquivo (espelho de parseCfeSatXmlMany).
 * @returns {ReturnType<typeof detectarCfeCancEmBloco>[]}
 */
function detectarCfeCancMany(xmlRaw) {
  const blocos = extrairBlocosCfeCanc(xmlRaw);
  const out = [];
  for (const b of blocos) {
    const c = detectarCfeCancEmBloco(b);
    if (c) out.push(c);
  }
  return out;
}

/** Primeiro cancelamento do arquivo (compat). Preferir `detectarCfeCancMany`. */
function detectarCfeCanc(xmlRaw) {
  const many = detectarCfeCancMany(xmlRaw);
  return many.length ? many[0] : null;
}

function isCfeCancXml(xmlRaw) {
  return detectarCfeCancMany(xmlRaw).length > 0;
}

/**
 * PDV/SEFAZ às vezes grava `AD….xml` só com Base64 do CF-e (às vezes gzip+Base64).
 * Se já for XML com tags, devolve igual. Senão tenta abrir.
 * @param {string} raw
 * @returns {string}
 */
function expandirAdSatSeBase64(raw) {
  const s = String(raw || '');
  const trimmed = s.trim();
  if (!trimmed) return s;
  if (/<(?:\w+:)?(?:CFe|CFeCanc|infCFe|NFe|infNFe|Nfse|infNFSe)\b/i.test(trimmed)) {
    return s;
  }
  const compact = trimmed.replace(/\s+/g, '');
  if (compact.length < 40 || !/^[A-Za-z0-9+/]+=*$/.test(compact)) return s;
  try {
    let buf = Buffer.from(compact, 'base64');
    if (buf.length < 8) return s;
    try {
      const zlib = require('zlib');
      if (buf[0] === 0x1f && buf[1] === 0x8b) {
        buf = zlib.gunzipSync(buf);
      }
    } catch (_) { /* não era gzip */ }
    const t = buf.toString('utf8');
    if (/<(?:\w+:)?(?:CFe|CFeCanc|infCFe)\b/i.test(t)) return t;
  } catch (_) { /* base64 inválido */ }
  return s;
}

/**
 * Remove os trechos `<CFeCanc>…</CFeCanc>` — o que sobra é só venda.
 * Arquivo misto (venda + cancelamento no mesmo XML) não pode esconder as vendas.
 */
function semBlocosCanc(xmlRaw) {
  return String(xmlRaw || '').replace(/<(?:\w+:)?CFeCanc\b[\s\S]*?<\/(?:\w+:)?CFeCanc>/gi, '');
}

/** Detecta CF-e SAT (mod. 59) — venda. CFeCanc é tratado à parte. */
function isCfeSatXml(xmlRaw) {
  const bruto = String(xmlRaw || '');
  // Misto: ainda é venda se sobrar CF-e depois de tirar os cancelamentos.
  const s = isCfeCancXml(bruto) ? semBlocosCanc(bruto) : bruto;
  if (isCfeCancXml(s)) return false;
  if (/<(?:\w+:)?infNFe\b/i.test(s) && !/<(?:\w+:)?infCFe\b/i.test(s)) return false;
  if (/<(?:\w+:)?infNFSe\b/i.test(s)) return false;
  if (/<(?:\w+:)?infCFe\b/i.test(s)) return true;
  if (/<(?:\w+:)?CFe\b/i.test(s) && /<(?:\w+:)?mod>\s*59\s*</i.test(s)) return true;
  if (/Id="CFe\d{40,}/i.test(s)) return true;
  return /<(?:\w+:)?mod>\s*59\s*</i.test(s) && /<(?:\w+:)?nserieSAT\b/i.test(s);
}

/**
 * Extrai CFOP + vProd por item `<det>` (CF-e SAT).
 * @returns {{ cfop: string, valor: number, xProd: string|null }[]}
 */
function extrairItensCfopCfe(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') return [];
  const xml = stripNs(xmlRaw);
  const itens = [];
  const detRe = /<det\b[^>]*>([\s\S]*?)<\/det>/gi;
  let dm;
  while ((dm = detRe.exec(xml))) {
    const blocoDet = dm[1];
    const imposto = bloco(blocoDet, 'imposto') || blocoDet;
    const icms = bloco(imposto, 'ICMS');
    const cfop = onlyDigits(tagValue(blocoDet, 'CFOP') || '');
    const valor =
      parseMoney(tagValue(blocoDet, 'vProd')) ??
      parseMoney(tagValue(blocoDet, 'vItem')) ??
      0;
    itens.push({
      nItem: tagValue(blocoDet, 'nItem') || null,
      cProd: tagValue(blocoDet, 'cProd') || null,
      gtin: tagValue(blocoDet, 'cEAN') || tagValue(blocoDet, 'cEANTrib') || null,
      cfop: cfop.length >= 4 ? cfop.slice(-4) : cfop,
      csosn: onlyDigits(tagValue(icms, 'CSOSN') || '') || null,
      cstIcms: onlyDigits(tagValue(icms, 'CST') || '') || null,
      valor: Number(valor) || 0,
      xProd: tagValue(blocoDet, 'xProd'),
      uCom: tagValue(blocoDet, 'uCom') || null,
      qCom: parseMoney(tagValue(blocoDet, 'qCom')),
      vUnCom: parseMoney(tagValue(blocoDet, 'vUnCom')),
      uTrib: tagValue(blocoDet, 'uTrib') || null,
      qTrib: parseMoney(tagValue(blocoDet, 'qTrib')),
      vUnTrib: parseMoney(tagValue(blocoDet, 'vUnTrib')),
      vDesc: parseMoney(tagValue(blocoDet, 'vDesc')) || 0,
      vOutro: parseMoney(tagValue(blocoDet, 'vOutro')) || 0,
      vBCIcms: parseMoney(tagValue(icms, 'vBC')),
      pICMS: parseMoney(tagValue(icms, 'pICMS')),
      vICMS: parseMoney(tagValue(icms, 'vICMS')),
      vICMSST: parseMoney(tagValue(icms, 'vICMSST')),
      ncm: onlyDigits(tagValue(blocoDet, 'NCM') || '') || null,
    });
  }
  return itens.filter((i) => i.cfop || i.valor > 0);
}

/**
 * @param {string} xmlRaw
 * @returns {object} shape compatível com parseNfeMercadoriaXml
 */
function parseCfeSatXml(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') {
    throw new Error('XML vazio ou inválido.');
  }
  const xml = stripNs(xmlRaw);

  if (!isCfeSatXml(xml)) {
    throw new Error('XML não parece CF-e SAT (modelo 59).');
  }

  const ide = bloco(xml, 'ide') || xml;
  const emit = bloco(xml, 'emit');
  const dest = bloco(xml, 'dest');
  const total = bloco(xml, 'total') || xml;

  const modelo = String(tagValue(ide, 'mod') || '59').trim();
  if (modelo && modelo !== '59') {
    throw new Error(`Modelo ${modelo} não é CF-e SAT (esperado 59).`);
  }

  const chaveId = (xml.match(/Id="CFe(\d{44})"/i) || [])[1] || null;
  const chaveTag = onlyDigits(tagValue(xml, ['chCFe', 'chaveAcesso']) || '');
  let chaveLimpa = chaveId || (chaveTag.length === 44 ? chaveTag : null);
  if (!chaveLimpa || chaveLimpa.length !== 44) {
    // Fallback estável: série SAT + nº cupom + data + CNPJ emitente (44 dígitos padded)
    const serieSat = onlyDigits(tagValue(ide, 'nserieSAT') || '');
    const nCFe = onlyDigits(tagValue(ide, 'nCFe') || '');
    const dEmi = onlyDigits(tagValue(ide, 'dEmi') || '');
    const cnpjEm = onlyDigits(tagValue(emit, ['CNPJ', 'CPF']) || '');
    const sintetico = onlyDigits(`${serieSat}${nCFe}${dEmi}${cnpjEm}`).slice(0, 44);
    if (sintetico.length >= 20) {
      chaveLimpa = sintetico.padStart(44, '0').slice(-44);
    }
  }
  if (!chaveLimpa || chaveLimpa.length !== 44) {
    throw new Error('Não foi possível identificar a chave do CF-e SAT (Id="CFe…" ou série/nº).');
  }

  const numero = tagValue(ide, 'nCFe') || null;
  const serieSat = tagValue(ide, 'nserieSAT') || null;
  const dataEmissao = parseDate(tagValue(ide, ['dEmi', 'dhEmi']));
  const competencia = competenciaFromDate(dataEmissao);
  if (!competencia) {
    throw new Error('Não foi possível identificar a data de emissão no CF-e SAT.');
  }

  const vCFe =
    parseMoney(tagValue(total, 'vCFe')) ??
    parseMoney(tagValue(xml, 'vCFe')) ??
    parseMoney(tagValue(total, 'vNF'));
  if (!vCFe || vCFe <= 0) {
    throw new Error('Não foi possível identificar o valor do cupom (vCFe).');
  }

  const emitCnpj = onlyDigits(tagValue(emit, ['CNPJ', 'CPF']) || '');
  const emitNome = tagValue(emit, ['xNome', 'xFant']) || null;
  const emitFantasia = tagValue(emit, 'xFant') || null;
  const emitIe = tagValue(emit, ['IE', 'IEST']) || null;
  const enderEmit = bloco(emit, 'enderEmit') || bloco(xml, 'enderEmit');
  const emitEnd = {
    logradouro: tagValue(enderEmit, 'xLgr') || null,
    numero: tagValue(enderEmit, 'nro') || null,
    complemento: tagValue(enderEmit, 'xCpl') || null,
    bairro: tagValue(enderEmit, 'xBairro') || null,
    municipio: tagValue(enderEmit, 'xMun') || null,
    uf: tagValue(enderEmit, 'UF') || null,
    cep: onlyDigits(tagValue(enderEmit, 'CEP') || '') || null,
    fone: tagValue(enderEmit, 'fone') || null,
  };

  const destDoc = onlyDigits(tagValue(dest, ['CNPJ', 'CPF']) || '') || null;
  const destNome = tagValue(dest, 'xNome') || null;

  const itens = extrairItensCfopCfe(xml);
  const produtos = itens.map((i) => i.xProd).filter(Boolean);
  const descricao =
    (produtos.length ? produtos.slice(0, 5).join('; ') : '') || 'CF-e SAT — venda';

  return {
    numero_nfse: numero,
    chave_acesso: chaveLimpa,
    situacao: 'ativa',
    status_original: null,
    data_emissao: dataEmissao,
    data_competencia: dataEmissao,
    competencia,
    tomador_doc: destDoc,
    tomador_nome: destNome,
    prestador_doc: emitCnpj || null,
    prestador_nome: emitNome,
    descricao_servico: descricao,
    valor_servico: vCFe,
    valor_iss: null,
    valor_liquido: vCFe,
    aliquota_iss: null,
    codigo_servico: null,
    dados_parseados: {
      layoutDetectado: 'sat',
      modelo: '59',
      serie: serieSat,
      nserieSAT: serieSat,
      naturezaOperacao: 'CF-e SAT',
      tpNF: '1',
      cnpjPrestador: emitCnpj || null,
      razaoPrestador: emitNome,
      fantasiaPrestador: emitFantasia,
      iePrestador: emitIe,
      prestadorLogradouro: emitEnd.logradouro,
      prestadorNumero: emitEnd.numero,
      prestadorComplemento: emitEnd.complemento,
      prestadorBairro: emitEnd.bairro,
      prestadorMunicipio: emitEnd.municipio,
      prestadorUf: emitEnd.uf,
      prestadorCep: emitEnd.cep,
      prestadorFone: emitEnd.fone,
      vProd: parseMoney(tagValue(total, 'vProd')) ?? vCFe,
      vDesc: parseMoney(tagValue(total, 'vDesc')),
      vCFe,
      vNF: vCFe,
      produtos,
      itens,
      tipoDocumento: 'cfe_sat',
    },
    _origemFaturamento: 'sat',
  };
}

/**
 * Parte envCFe / LoteCFe (vários CF-e no mesmo XML) em blocos de 1 cupom.
 * Espelho do parseNfseXmlMany — 1 arquivo → N vendas.
 * @param {string} xmlRaw
 * @returns {string[]}
 */
function extrairBlocosCfeSat(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') return [];
  // Tira os cancelamentos primeiro: num arquivo misto as VENDAS continuam valendo.
  const semCanc = isCfeCancXml(xmlRaw) ? semBlocosCanc(xmlRaw) : xmlRaw;
  if (!/<(?:\w+:)?infCFe\b/i.test(semCanc)) return [];
  const xml = stripNs(semCanc);
  const out = [];
  const reCfe = /<CFe\b[\s\S]*?<\/CFe>/gi;
  let m;
  while ((m = reCfe.exec(xml))) {
    const b = m[0];
    if (!/<infCFe\b/i.test(b)) continue;
    out.push(b);
  }
  if (out.length) return out;

  const reInf = /<infCFe\b[\s\S]*?<\/infCFe>/gi;
  while ((m = reInf.exec(xml))) {
    out.push(`<CFe>${m[0]}</CFe>`);
  }
  if (out.length) return out;
  return [xml];
}

/**
 * @param {string} xmlRaw
 * @returns {{ parsed: object, xml: string }[]}
 */
function parseCfeSatXmlMany(xmlRaw) {
  const blocos = extrairBlocosCfeSat(xmlRaw);
  if (!blocos.length) {
    throw new Error('XML não parece CF-e SAT (modelo 59).');
  }
  return blocos.map((blocoXml) => ({
    parsed: parseCfeSatXml(blocoXml),
    xml: blocoXml,
  }));
}

module.exports = {
  isCfeSatXml,
  isCfeCancXml,
  detectarCfeCanc,
  detectarCfeCancMany,
  extrairBlocosCfeCanc,
  semBlocosCanc,
  expandirAdSatSeBase64,
  parseCfeSatXml,
  parseCfeSatXmlMany,
  extrairBlocosCfeSat,
  extrairItensCfopCfe,
};
