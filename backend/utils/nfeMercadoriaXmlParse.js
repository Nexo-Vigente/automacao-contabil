/**
 * Parser de NF-e (mod. 55) e NFC-e (mod. 65) — mercadoria / comércio.
 * Layout portalfiscal (nfeProc / NFe / infNFe). Não cobre NFS-e.
 * Saída (tpNF=1) e entrada (tpNF=0) — o sentido emitida/tomada é classificado no faturamento.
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
    // Abertura precisa casar o nome completo da tag. `[^>]*` logo após o
    // nome fazia a busca por <vNF> começar em <vNFTot> quando esse total
    // aparece antes de <ICMSTot> (layout real de NF-e de fornecedor).
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}\\s*>`, 'i');
    const m = xml.match(re);
    if (m && m[1] != null) {
      const v = m[1].trim().replace(/<!\[CDATA\[([\s\S]*?)\]\]>/i, '$1').trim();
      if (v) return v;
    }
  }
  return null;
}

/** Detecta XML de NF-e/NFC-e (mercadoria) vs NFS-e. */
function isNfeMercadoriaXml(xmlRaw) {
  const s = String(xmlRaw || '');
  if (!/<(?:\w+:)?(?:nfeProc|NFe|infNFe)\b/i.test(s)) return false;
  // NFS-e nacional usa infNFSe — não confundir
  if (/<(?:\w+:)?infNFSe\b/i.test(s) && !/<(?:\w+:)?infNFe\b/i.test(s)) return false;
  return /<(?:\w+:)?mod>\s*(55|65)\s*</i.test(s) || /Id="NFe\d{44}"/i.test(s);
}

function bloco(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[\\s\\S]*?<\\/${tag}>`, 'i'));
  return m ? m[0] : '';
}

function blocos(xml, tag) {
  return [...String(xml || '').matchAll(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'gi'))]
    .map((m) => m[0]);
}

/**
 * Alguns pacotes do Cofre trazem autorização e cancelamento no mesmo nfeProc.
 * O infProt continua cStat=100; o retEvento deve ser lido no próprio bloco e
 * só vale quando o evento homologado aponta para a chave da nota.
 */
function detectarCancelamentoNfeEmbutido(xmlRaw, chaveNota) {
  const xml = stripNs(xmlRaw);
  const chaveEsperada = onlyDigits(chaveNota);
  for (const retEvento of blocos(xml, 'retEvento')) {
    const tpEvento = onlyDigits(tagValue(retEvento, 'tpEvento') || '');
    const cStat = onlyDigits(tagValue(retEvento, 'cStat') || '');
    const chNFe = onlyDigits(tagValue(retEvento, 'chNFe') || '');
    if (!['110111', '110112'].includes(tpEvento)) continue;
    if (!['101', '135', '155'].includes(cStat)) continue;
    if (!chNFe || chNFe.length !== 44 || chNFe !== chaveEsperada) continue;
    return {
      tpEvento,
      cStat,
      chNFe,
      nProt: tagValue(retEvento, 'nProt') || null,
      xMotivo: tagValue(retEvento, 'xMotivo') || null,
    };
  }
  return null;
}

/**
 * @param {string} xmlRaw
 * @returns {object} mesmo shape de parseNfseXml (compatível com faturamento)
 */
function parseNfeMercadoriaXml(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') {
    throw new Error('XML vazio ou inválido.');
  }
  const xml = stripNs(xmlRaw);

  if (!/<(?:nfeProc|NFe|infNFe)\b/i.test(xml)) {
    throw new Error('XML não parece NF-e/NFC-e de mercadoria (layout SEFAZ).');
  }

  const ide = bloco(xml, 'ide') || xml;
  const emit = bloco(xml, 'emit');
  const dest = bloco(xml, 'dest');
  const total = bloco(xml, 'total') || xml;
  const prot = bloco(xml, 'infProt') || bloco(xml, 'protNFe') || '';

  const modelo = String(tagValue(ide, 'mod') || '').trim();
  if (modelo && modelo !== '55' && modelo !== '65') {
    throw new Error(`Modelo ${modelo} não suportado neste import (use NFC-e 65 ou NF-e 55).`);
  }

  const tpNF = String(tagValue(ide, 'tpNF') || '1').trim();
  const tpEmis = String(tagValue(ide, 'tpEmis') || '1').trim();
  const finNFe = String(tagValue(ide, 'finNFe') || '').trim() || null;

  const chaveId = (xml.match(/Id="NFe(\d{44})"/i) || [])[1] || null;
  // chNFe do protocolo (autorização) — em contingência o Id pode ser outra chave;
  // a SEFAZ autoriza a chave que está no protNFe.
  const chaveProt = onlyDigits(tagValue(prot, 'chNFe') || '') || null;
  const chaveTag = onlyDigits(tagValue(xml, ['chNFe', 'chaveAcesso']) || '');
  const cStat = tagValue(prot, 'cStat') || tagValue(xml, 'cStat');
  const nProt = tagValue(prot, 'nProt') || null;

  // Preferir chave autorizada pelo protocolo (cStat 100) quando existir.
  // Assim XML de contingência + XML autorizado (mesmo nProt/chNFe) viram a MESMA chave.
  let chaveLimpa = null;
  if (chaveProt && chaveProt.length === 44 && String(cStat || '').trim() === '100') {
    chaveLimpa = chaveProt;
  } else {
    chaveLimpa = chaveId || (chaveTag.length === 44 ? chaveTag : null);
  }
  if (!chaveLimpa || chaveLimpa.length !== 44) {
    throw new Error('Não foi possível identificar a chave de acesso (44 dígitos) no XML.');
  }

  const chavesReferenciadas = [...new Set(
    blocos(xml, 'NFref')
      .map((ref) => onlyDigits(tagValue(ref, 'refNFe') || ''))
      .filter((chave) => chave.length === 44),
  )];
  const cancelamentoEmbutido = detectarCancelamentoNfeEmbutido(xml, chaveLimpa);

  const numero = tagValue(ide, 'nNF') || null;
  const natOp = tagValue(ide, 'natOp') || '';
  const dataEmissao = parseDate(tagValue(ide, ['dhEmi', 'dEmi']));
  const competencia = competenciaFromDate(dataEmissao);
  if (!competencia) {
    throw new Error('Não foi possível identificar a data de emissão no XML.');
  }

  const vNF =
    parseMoney(tagValue(total, 'vNF')) ??
    parseMoney(tagValue(xml, 'vNF'));
  // 0.00 é válido (ex.: devolução zerada) — só falta de tag é erro
  if (vNF == null) {
    throw new Error('Não foi possível identificar o valor da nota (vNF).');
  }

  const emitCnpj = onlyDigits(tagValue(emit, ['CNPJ', 'CPF']) || '');
  const emitNome =
    tagValue(emit, ['xNome', 'xFant']) ||
    tagValue(emit, 'xFant') ||
    null;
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
  const destIe = tagValue(dest, 'IE') || null;
  const enderDest = bloco(dest, 'enderDest') || bloco(xml, 'enderDest');
  const destEnd = {
    logradouro: tagValue(enderDest, 'xLgr') || null,
    numero: tagValue(enderDest, 'nro') || null,
    complemento: tagValue(enderDest, 'xCpl') || null,
    bairro: tagValue(enderDest, 'xBairro') || null,
    municipio: tagValue(enderDest, 'xMun') || null,
    uf: tagValue(enderDest, 'UF') || null,
    cep: onlyDigits(tagValue(enderDest, 'CEP') || '') || null,
  };

  const xMotivo = tagValue(prot, 'xMotivo') || null;
  // 100 autorizada; 101/135/155 cancelamento típico; sem prot = assume ativa (arquivo emitido)
  let situacao = 'ativa';
  if ((cStat && /^(101|135|155)$/.test(String(cStat).trim())) || cancelamentoEmbutido) {
    situacao = 'cancelada';
  }

  const serie = tagValue(ide, 'serie') || null;
  const itens = extrairItensCfopDoXml(xml);
  const produtos = itens.map((i) => i.xProd).filter(Boolean);
  const ehEntrada = tpNF === '0';
  const descricao =
    natOp ||
    (produtos.length ? produtos.slice(0, 5).join('; ') : '') ||
    (modelo === '65'
      ? 'NFC-e — venda'
      : ehEntrada
        ? 'NF-e — entrada/compra'
        : 'NF-e — venda');

  const origemDb = modelo === '65' ? 'nfce' : 'nfe';
  const icmsTot = bloco(total, 'ICMSTot') || total;

  return {
    numero_nfse: numero,
    chave_acesso: chaveLimpa,
    situacao,
    status_original: cStat || null,
    data_emissao: dataEmissao,
    data_competencia: dataEmissao,
    competencia,
    tomador_doc: destDoc,
    tomador_nome: destNome,
    prestador_doc: emitCnpj || null,
    prestador_nome: emitNome,
    descricao_servico: descricao,
    valor_servico: vNF,
    valor_iss: null,
    valor_liquido: vNF,
    aliquota_iss: null,
    codigo_servico: null,
    dados_parseados: {
      layoutDetectado: modelo === '65' ? 'nfce' : 'nfe',
      modelo: modelo || (chaveLimpa[20] === '6' ? '65' : '55'),
      serie,
      naturezaOperacao: natOp || null,
      tpNF: tpNF || '1',
      tpEmis: tpEmis || '1',
      finNFe,
      chavesReferenciadas,
      nProt: nProt || null,
      chaveId: chaveId || null,
      chaveProt: chaveProt && chaveProt.length === 44 ? chaveProt : null,
      contingencia: tpEmis !== '1',
      cStat: cStat || null,
      xMotivo: xMotivo || null,
      cancelamentoEmbutido,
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
      tomadorLogradouro: destEnd.logradouro,
      tomadorNumero: destEnd.numero,
      tomadorComplemento: destEnd.complemento,
      tomadorBairro: destEnd.bairro,
      tomadorMunicipio: destEnd.municipio,
      tomadorUf: destEnd.uf,
      tomadorCep: destEnd.cep,
      ieTomador: destIe,
      vProd: parseMoney(tagValue(icmsTot, 'vProd')),
      vDesc: parseMoney(tagValue(icmsTot, 'vDesc')),
      vFrete: parseMoney(tagValue(icmsTot, 'vFrete')),
      vICMS: parseMoney(tagValue(icmsTot, 'vICMS')),
      vIPI: parseMoney(tagValue(icmsTot, 'vIPI')),
      vPIS: parseMoney(tagValue(icmsTot, 'vPIS')),
      vCOFINS: parseMoney(tagValue(icmsTot, 'vCOFINS')),
      vNF,
      produtos,
      itens,
      tipoDocumento: ehEntrada ? 'mercadoria_entrada' : 'mercadoria_saida',
    },
    _origemFaturamento: origemDb,
  };
}

/**
 * Extrai CFOP + vProd por item `<det>` (NF-e/NFC-e). Aceita XML cru ou já sem namespace.
 * @returns {{ cfop: string, valor: number, xProd: string|null }[]}
 */
function extrairItensCfopDoXml(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') return [];
  const xml = stripNs(xmlRaw);
  const itens = [];
  const detRe = /<det\b[^>]*>([\s\S]*?)<\/det>/gi;
  let dm;
  while ((dm = detRe.exec(xml))) {
    const blocoDet = dm[1];
    const imposto = bloco(blocoDet, 'imposto') || blocoDet;
    const icms = bloco(imposto, 'ICMS');
    const ipi = bloco(imposto, 'IPI');
    const cfop = onlyDigits(tagValue(blocoDet, 'CFOP') || '');
    if (!cfop) continue;
    const valor =
      parseMoney(tagValue(blocoDet, 'vProd')) ??
      parseMoney(tagValue(blocoDet, 'vNF')) ??
      0;
    const nItem = tagValue(blocoDet, 'nItem') || null;
    const cProd = tagValue(blocoDet, 'cProd') || null;
    const gtin = tagValue(blocoDet, 'cEAN') || tagValue(blocoDet, 'cEANTrib') || null;
    const uCom = tagValue(blocoDet, 'uCom') || null;
    const qCom = parseMoney(tagValue(blocoDet, 'qCom'));
    const vUnCom = parseMoney(tagValue(blocoDet, 'vUnCom'));
    const uTrib = tagValue(blocoDet, 'uTrib') || null;
    const qTrib = parseMoney(tagValue(blocoDet, 'qTrib'));
    const vUnTrib = parseMoney(tagValue(blocoDet, 'vUnTrib'));
    itens.push({
      nItem,
      cProd,
      gtin,
      cfop: cfop.length >= 4 ? cfop.slice(-4) : cfop,
      csosn: onlyDigits(tagValue(icms, 'CSOSN') || '') || null,
      cstIcms: onlyDigits(tagValue(icms, 'CST') || '') || null,
      cstIpi: onlyDigits(tagValue(ipi, 'CST') || '') || null,
      valor: Number(valor) || 0,
      xProd: tagValue(blocoDet, 'xProd'),
      uCom,
      qCom,
      vUnCom,
      uTrib,
      qTrib,
      vUnTrib,
      vFrete: parseMoney(tagValue(blocoDet, 'vFrete')) || 0,
      vSeg: parseMoney(tagValue(blocoDet, 'vSeg')) || 0,
      vDesc: parseMoney(tagValue(blocoDet, 'vDesc')) || 0,
      vOutro: parseMoney(tagValue(blocoDet, 'vOutro')) || 0,
      vBCIcms: parseMoney(tagValue(icms, 'vBC')),
      pICMS: parseMoney(tagValue(icms, 'pICMS')),
      vICMS: parseMoney(tagValue(icms, 'vICMS')),
      vICMSST: parseMoney(tagValue(icms, 'vICMSST')),
      vBCIpi: parseMoney(tagValue(ipi, 'vBC')),
      pIPI: parseMoney(tagValue(ipi, 'pIPI')),
      vIPI: parseMoney(tagValue(ipi, 'vIPI')),
      vPIS: parseMoney(tagValue(blocoDet, 'vPIS')) || 0,
      vCOFINS: parseMoney(tagValue(blocoDet, 'vCOFINS')) || 0,
      ncm: onlyDigits(tagValue(blocoDet, 'NCM') || '') || null,
    });
  }
  return itens;
}

/**
 * Parte enviNFe / lote com várias NF-e/NFC-e no mesmo XML (oficial: 1–50).
 * Prefere nfeProc completo; senão cada <NFe> com infNFe.
 * @param {string} xmlRaw
 * @returns {string[]}
 */
function extrairBlocosNfeMercadoria(xmlRaw) {
  if (!xmlRaw || typeof xmlRaw !== 'string') return [];
  const xml = stripNs(xmlRaw);
  const out = [];

  const reProc = /<nfeProc\b[\s\S]*?<\/nfeProc>/gi;
  let m;
  while ((m = reProc.exec(xml))) {
    const b = m[0];
    if (/<infNFe\b/i.test(b)) out.push(b);
  }
  if (out.length) return out;

  const reNfe = /<NFe\b[\s\S]*?<\/NFe>/gi;
  while ((m = reNfe.exec(xml))) {
    const b = m[0];
    if (!/<infNFe\b/i.test(b)) continue;
    // Ignora envelope vazio / assinatura solta
    if (!/<(?:mod|Id=)/i.test(b) && !/Id="NFe\d{44}"/i.test(b)) continue;
    out.push(b);
  }
  if (out.length) return out;

  if (/<infNFe\b/i.test(xml)) return [xml];
  return [];
}

/**
 * @param {string} xmlRaw
 * @returns {{ parsed: object, xml: string }[]}
 */
function parseNfeMercadoriaXmlMany(xmlRaw) {
  const blocos = extrairBlocosNfeMercadoria(xmlRaw);
  if (!blocos.length) {
    // Fallback: 1 doc unitário (comportamento antigo)
    return [{ parsed: parseNfeMercadoriaXml(xmlRaw), xml: xmlRaw }];
  }
  return blocos.map((blocoXml) => ({
    parsed: parseNfeMercadoriaXml(blocoXml),
    xml: blocoXml,
  }));
}

module.exports = {
  parseNfeMercadoriaXml,
  parseNfeMercadoriaXmlMany,
  extrairBlocosNfeMercadoria,
  isNfeMercadoriaXml,
  extrairItensCfopDoXml,
  detectarCancelamentoNfeEmbutido,
};
