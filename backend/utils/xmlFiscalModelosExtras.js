/**
 * Detectores de DF-e / auxiliares que NÃO entram no faturamento de venda típico
 * (CT-e, MDF-e, BP-e, NFCom, NF3-e, inutilização…).
 *
 * Objetivo: reconhecer no preview com aviso claro; estrutura pronta
 * para, no futuro, importar receita de nicho (ex. transportadora → CT-e).
 *
 * Não parseia valores — só identifica o modelo.
 */

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * @typedef {{
 *   codigo: string,
 *   modelo: string|null,
 *   titulo: string,
 *   label: string,
 *   motivo: string,
 *   entraReceitaHoje: boolean,
 *   podeEntrarReceitaFuturo: boolean,
 *   cancelavelFuturo: boolean,
 *   grupoErro: string,
 * }} ModeloFiscalExtra
 */

/** @type {Record<string, Omit<ModeloFiscalExtra, 'codigo'|'modelo'>>} */
const CATALOGO = {
  cte: {
    titulo: 'CT-e — Conhecimento de Transporte (mod. 57)',
    label: 'CT-e (transporte)',
    motivo:
      'É frete/transporte de carga, não venda de mercadoria nem NFS-e de serviço local. '
      + 'Hoje não entra no faturamento deste módulo. Se a empresa for transportadora, dá para ligar depois.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: true,
    cancelavelFuturo: true,
    grupoErro: 'cte',
  },
  mdfe: {
    titulo: 'MDF-e — Manifesto de Documentos Fiscais',
    label: 'MDF-e (manifesto)',
    motivo:
      'Só agrupa NF-e/CT-e da viagem. Não é nota de venda — nunca entra como receita.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: false,
    grupoErro: 'mdfe',
  },
  bpe: {
    titulo: 'BP-e — Bilhete de Passagem Eletrônico',
    label: 'BP-e (passagem)',
    motivo:
      'É passagem de passageiros. Hoje não entra no fat. Se a empresa for de transporte de passageiros, dá para ligar depois.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: true,
    cancelavelFuturo: true,
    grupoErro: 'bpe',
  },
  nfcom: {
    titulo: 'NFCom — Serviços de Comunicação (mod. 62)',
    label: 'NFCom (telecom)',
    motivo:
      'Nota de telecom/comunicação (substitui mod. 21/22). Hoje não entra no fat de varejo/serviço local.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: true,
    cancelavelFuturo: true,
    grupoErro: 'nfcom',
  },
  nf3e: {
    titulo: 'NF3-e — Energia Elétrica',
    label: 'NF3-e (energia)',
    motivo:
      'Documento de energia elétrica (concessionária). Não é o faturamento típico do escritório.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: true,
    grupoErro: 'nf3e',
  },
  inutilizacao: {
    titulo: 'Inutilização de numeração NF-e/NFC-e',
    label: 'Inutilização',
    motivo:
      'Anula números que não foram usados. Não há venda nesse arquivo — pode ignorar.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: false,
    grupoErro: 'inutilizacao',
  },
  evento_cte: {
    titulo: 'Evento de CT-e (cancelamento / CC-e frete)',
    label: 'Evento CT-e',
    motivo:
      'Protocolo de evento do CT-e, não é frete novo. Quando o CT-e entrar no fat, o cancelamento seguirá o mesmo padrão da NF-e.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: true,
    grupoErro: 'cte',
  },
  nfae: {
    titulo: 'NFA-e — Nota Fiscal Avulsa',
    label: 'NFA-e (avulsa)',
    motivo:
      'Nota avulsa estadual. Caso raro no escritório; hoje não importa automaticamente.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: true,
    cancelavelFuturo: true,
    grupoErro: 'nfae',
  },
  protocolo_nfe: {
    titulo: 'Protocolo/recibo de lote SEFAZ (retEnviNFe / protNFe)',
    label: 'Protocolo (não é nota)',
    motivo:
      'É só o recibo da SEFAZ dizendo que o lote foi processado — traz a chave e o número do protocolo, '
      + 'mas não tem emitente, valor nem itens. A nota está no XML de autorização (nfeProc) correspondente. '
      + 'Pode ignorar este arquivo: nada de receita se perde.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: false,
    grupoErro: 'protocolo',
  },
  nao_fiscal: {
    titulo: 'Arquivo .xml que não é documento fiscal',
    label: 'Não fiscal (planilha/relatório)',
    motivo:
      'Tem extensão .xml, mas o conteúdo é planilha/relatório (Excel SpreadsheetML, HTML) — não é NFS-e, '
      + 'NF-e/NFC-e nem CF-e SAT. Provavelmente entrou junto na pasta por engano.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: false,
    grupoErro: 'nao_fiscal',
  },
  distdfe: {
    titulo: 'Distribuição DF-e (NFeDistribuicaoDFe / docZip)',
    label: 'DistDFe (SEFAZ)',
    motivo:
      'É o retorno da consulta SEFAZ com até 50 documentos em docZip (gzip+base64), não uma nota solta. '
      + 'Não importe este XML no faturamento por pasta. Use a entrada automática da SEFAZ ou descompacte cada docZip em XML unitário (nfeProc/evento) e importe esses.',
    entraReceitaHoje: false,
    podeEntrarReceitaFuturo: false,
    cancelavelFuturo: false,
    grupoErro: 'distdfe',
  },
};

function tagMod(s) {
  const m = s.match(/<(?:\w+:)?mod[^>]*>\s*(\d{2})\s*</i);
  return m ? m[1] : null;
}

/**
 * Remove Signature/SignatureValue — Base64 da assinatura gera falso positivo
 * em qualquer regex de texto ("NFae" dentro do hash).
 */
function semAssinaturaXml(xml) {
  return String(xml || '')
    .replace(/<(?:\w+:)?SignatureValue\b[\s\S]*?<\/(?:\w+:)?SignatureValue>/gi, '')
    .replace(/<(?:\w+:)?Signature\b[\s\S]*?<\/(?:\w+:)?Signature>/gi, '');
}

/** NF-e (55) / NFC-e (65) de mercadoria — nunca pode virar “modelo extra” por heurística frouxa. */
function ehNfeOuNfceMercadoria(s) {
  if (!/<(?:\w+:)?infNFe\b/i.test(s)) return false;
  if (/<(?:\w+:)?infCTe\b/i.test(s) || /<(?:\w+:)?infMDFe\b/i.test(s)) return false;
  const mod = tagMod(s);
  return mod === '55' || mod === '65';
}

/**
 * Identifica DF-e / auxiliar que não é NFS-e, NF-e/NFC-e nem CF-e SAT.
 * @returns {ModeloFiscalExtra|null}
 */
function detectarModeloFiscalExtra(xmlRaw) {
  const sFull = String(xmlRaw || '');
  if (!sFull || sFull.length < 20) return null;
  // Tags estruturais usam o XML completo; texto livre usa corpo sem assinatura.
  const s = semAssinaturaXml(sFull);

  // Tem alguma nota de verdade aqui dentro? Se sim, nada abaixo se aplica.
  const temDocFiscal = /<(?:\w+:)?(?:infNFe|infCFe|CFeCanc|InfNfse|infNFSe|CompNfse|Nfse|NFSE)\b/i.test(s);

  // Planilha/HTML com extensão .xml — não é fiscal de jeito nenhum
  if (
    !temDocFiscal
    && (/<\?mso-application/i.test(sFull)
      || /<Workbook\b/i.test(sFull)
      || /<(?:\w+:)?html\b/i.test(sFull))
  ) {
    return { codigo: 'nao_fiscal', modelo: null, ...CATALOGO.nao_fiscal };
  }

  // Recibo/protocolo de lote SEFAZ sem nota junto (retEnviNFe, protNFe solto…)
  if (
    !temDocFiscal
    && (/<(?:\w+:)?retEnviNFe\b/i.test(s)
      || /<(?:\w+:)?retConsReciNFe\b/i.test(s)
      || /<(?:\w+:)?retConsSitNFe\b/i.test(s)
      || /<(?:\w+:)?protNFe\b/i.test(s))
  ) {
    return { codigo: 'protocolo_nfe', modelo: null, ...CATALOGO.protocolo_nfe };
  }

  // DistDFe (antes de confundir com NFe embutida em texto)
  if (
    /<(?:\w+:)?retDistDFeInt\b/i.test(s)
    || /<(?:\w+:)?distDFeInt\b/i.test(s)
    || (/<(?:\w+:)?docZip\b/i.test(s) && /<(?:\w+:)?loteDistDFeInt\b/i.test(s))
  ) {
    return { codigo: 'distdfe', modelo: null, ...CATALOGO.distdfe };
  }

  // Inutilização — SÓ por tag (não por texto solto: Base64 pode inventar “INUTILIZAR…”)
  if (
    /<(?:\w+:)?inutNFe\b/i.test(s)
    || /<(?:\w+:)?retInutNFe\b/i.test(s)
    || /<(?:\w+:)?ProcInutNFe\b/i.test(s)
  ) {
    return { codigo: 'inutilizacao', modelo: null, ...CATALOGO.inutilizacao };
  }

  // Evento CT-e
  if (
    /<(?:\w+:)?procEventoCTe\b/i.test(s)
    || (/<(?:\w+:)?infEvento\b/i.test(s) && /<(?:\w+:)?chCTe\b/i.test(s))
  ) {
    return { codigo: 'evento_cte', modelo: '57', ...CATALOGO.evento_cte };
  }

  // MDF-e (antes do CT-e genérico) — tags; mod 58 só se NÃO for NF-e/NFC-e
  if (
    /<(?:\w+:)?infMDFe\b/i.test(s)
    || /<(?:\w+:)?MDFe\b/i.test(s)
    || /<(?:\w+:)?procMDFe\b/i.test(s)
    || (tagMod(s) === '58' && !ehNfeOuNfceMercadoria(s))
  ) {
    return { codigo: 'mdfe', modelo: '58', ...CATALOGO.mdfe };
  }

  // BP-e
  if (
    /<(?:\w+:)?infBPe\b/i.test(s)
    || /<(?:\w+:)?BPe\b/i.test(s)
    || /<(?:\w+:)?procBPe\b/i.test(s)
    || (tagMod(s) === '63' && !ehNfeOuNfceMercadoria(s))
  ) {
    return { codigo: 'bpe', modelo: '63', ...CATALOGO.bpe };
  }

  // NFCom
  if (
    /<(?:\w+:)?infNFCom\b/i.test(s)
    || /<(?:\w+:)?NFCom\b/i.test(s)
    || (tagMod(s) === '62' && !ehNfeOuNfceMercadoria(s))
  ) {
    return { codigo: 'nfcom', modelo: '62', ...CATALOGO.nfcom };
  }

  // NF3-e energia
  if (
    /<(?:\w+:)?infNF3e\b/i.test(s)
    || /<(?:\w+:)?NF3e\b/i.test(s)
    || (tagMod(s) === '66' && !ehNfeOuNfceMercadoria(s))
  ) {
    return { codigo: 'nf3e', modelo: '66', ...CATALOGO.nf3e };
  }

  // CT-e
  if (
    /<(?:\w+:)?infCTe\b/i.test(s)
    || /<(?:\w+:)?CTe\b/i.test(s)
    || /<(?:\w+:)?procCTe\b/i.test(s)
    || (tagMod(s) === '57' && !ehNfeOuNfceMercadoria(s))
  ) {
    return { codigo: 'cte', modelo: '57', ...CATALOGO.cte };
  }

  // NFA-e — texto explícito no corpo (já sem Signature). NFC-e 65 nunca.
  if (
    /nota\s*fiscal\s*avulsa/i.test(s)
    && /<(?:\w+:)?infNFe\b/i.test(s)
    && tagMod(s) !== '65'
  ) {
    return { codigo: 'nfae', modelo: tagMod(s) || '55', ...CATALOGO.nfae };
  }

  // Guardrail final: NF-e/NFC-e de mercadoria não vira outro “modelo extra”.
  if (ehNfeOuNfceMercadoria(s)) return null;

  return null;
}

function mensagemModeloExtra(info) {
  if (!info) return 'XML fiscal auxiliar — não entra no faturamento.';
  return `${info.titulo}: ${info.motivo}`;
}

/**
 * Stub futuro: quando `entraReceitaHoje` virar true no catálogo,
 * o faturamento poderá chamar parsers dedicados daqui.
 */
function catalogoModelosExtras() {
  return { ...CATALOGO };
}

module.exports = {
  onlyDigits,
  CATALOGO,
  detectarModeloFiscalExtra,
  mensagemModeloExtra,
  catalogoModelosExtras,
};
