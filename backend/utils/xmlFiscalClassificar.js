/**
 * Classifica XML fiscal: NFS-e × NF-e/NFC-e e emitida × tomada (pelo CNPJ da empresa).
 */

const { isNfeMercadoriaXml } = require('./nfeMercadoriaXmlParse');
const { isCfeSatXml } = require('./cfeSatXmlParse');
const { detectarModeloFiscalExtra, mensagemModeloExtra } = require('./xmlFiscalModelosExtras');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * NFS-e nacional (SIEG): muitas vezes NÃO tem &lt;tpEvento&gt; — o código vem no
 * Id="EVT{chNFSe}{tpEvento}{nSeq}" (medido Massaguaçu 05/08/2026: …101101001).
 */
function extrairTpEventoDoIdNfse(xml, chNFSeHint) {
  const id = ((String(xml).match(/<(?:\w+:)?infEvento\b[^>]*\bId\s*=\s*["']([^"']+)["']/i) || [])[1] || '').trim();
  if (!id) return null;
  const corpo = id.replace(/^EVT/i, '');
  if (chNFSeHint && corpo.startsWith(chNFSeHint) && corpo.length >= chNFSeHint.length + 6) {
    return corpo.slice(chNFSeHint.length, chNFSeHint.length + 6);
  }
  // Fallback: últimos 9 = tp(6)+seq(3) se a chave tem tamanho fixo ~50
  const m = corpo.match(/(\d{6})(\d{3})$/);
  return m ? m[1] : null;
}

/**
 * Protocolo de evento (NF-e SEFAZ ou NFS-e nacional) — NÃO é nota.
 * Portal mistura *-procEventoNFe.xml com *-procNFe.xml no mesmo ZIP.
 * NFS-e nacional: <evento> + tpEvento 101101/105102/… + chNFSe (SIEG / ADN).
 * ⚠️ No Cofre SIEG o XML real muitas vezes só tem Id="EVT…101101001" (sem tag tpEvento).
 */
function detectarProcEventoNfe(xmlRaw) {
  const s = String(xmlRaw || '');
  const isProc = /<(?:\w+:)?procEventoNFe\b/i.test(s);
  const isEventoSemNota = /<(?:\w+:)?(?:infEvento|infPedReg)\b/i.test(s)
    && /<(?:\w+:)?tpEvento\b/i.test(s)
    && !/<(?:\w+:)?infNFe\b/i.test(s)
    && !/<(?:\w+:)?infNFSe\b/i.test(s);
  // Evento NFS-e: raiz <evento> + chNFSe (tag ou embutido no Id EVT…) e sem infNFSe
  const isEventoNfse = /<(?:\w+:)?evento\b/i.test(s)
    && (
      /<(?:\w+:)?chNFSe\b/i.test(s)
      || /Cancelamento de NFS-?e/i.test(s)
      || /<(?:\w+:)?infEvento\b[^>]*\bId\s*=\s*["']EVT/i.test(s)
    )
    && !/<(?:\w+:)?infNFSe\b/i.test(s);
  if (!isProc && !isEventoSemNota && !isEventoNfse) return null;

  let tpEvento = (s.match(/<(?:\w+:)?tpEvento[^>]*>([\s\S]*?)<\//i) || [])[1]?.trim() || null;
  if (tpEvento) tpEvento = String(tpEvento).replace(/^e/i, '').trim();
  // ADN/SIEG real: o tipo vem como tag filha <e101101>…</e101101> (não tpEvento).
  if (!tpEvento) {
    const tagE = (s.match(/<(?:\w+:)?e(\d{6})\b/i) || [])[1];
    if (tagE) tpEvento = tagE;
  }
  let descEvento = (s.match(/<(?:\w+:)?descEvento[^>]*>([\s\S]*?)<\//i) || [])[1]?.trim() || null;
  if (!descEvento) {
    descEvento = (s.match(/<(?:\w+:)?xDesc[^>]*>([\s\S]*?)<\//i) || [])[1]?.trim() || null;
  }
  const chNFe = onlyDigits((s.match(/<(?:\w+:)?chNFe[^>]*>([\s\S]*?)<\//i) || [])[1] || '');
  const chNFSeRaw = ((s.match(/<(?:\w+:)?chNFSe[^>]*>([\s\S]*?)<\//i) || [])[1] || '').trim();
  const chNFSeDigits = onlyDigits(chNFSeRaw);
  let chNFSe = chNFSeDigits.length >= 44
    ? chNFSeDigits
    : (chNFSeRaw.match(/[0-9A-Za-z]{44,60}/) || [])[0] || null;

  // Id="EVT{chave}{tp}{seq}" (NFS-e) — preenche tp e, se faltar, a chave.
  // NÃO usar Id="ID110111{chNFe}{nSeq}" de NF-e: isso virava "chNFSe" falsa
  // (ex.: ID1101113526…) e o cancelamento órfão no import.
  if (!tpEvento || !chNFSe) {
    const id = ((s.match(/<(?:\w+:)?infEvento\b[^>]*\bId\s*=\s*["']([^"']+)["']/i) || [])[1] || '').trim();
    if (/^EVT/i.test(id)) {
      const corpo = id.replace(/^EVT/i, '');
      if (!chNFSe && corpo.length >= 50) {
        // chave NFS-e nacional costuma ter 50 chars alfanuméricos
        const cand = corpo.slice(0, 50);
        if (/^[0-9A-Za-z]{44,50}$/.test(cand)) chNFSe = cand;
      }
      if (!tpEvento) {
        const tpId = extrairTpEventoDoIdNfse(s, chNFSe);
        if (tpId) tpEvento = tpId;
      }
    } else if (!tpEvento && /^ID\d{6}/i.test(id)) {
      // NF-e: Id="ID{tpEvento}{chNFe}{nSeq}" — só o tipo, nunca chNFSe
      const tpId = (id.match(/^ID(\d{6})/i) || [])[1];
      if (tpId) tpEvento = tpId;
    }
  }

  const chNFeOk = chNFe.length === 44 ? chNFe : null;
  return {
    tpEvento,
    descEvento,
    chNFe: chNFeOk,
    chNFSe,
    /** Chave da nota alvo — NF-e 44 tem prioridade (nunca Id=ID110111…). */
    chave: chNFeOk || chNFSe || null,
  };
}

function nomeEventoNfe(info) {
  if (info?.descEvento) return info.descEvento;
  const tp = String(info?.tpEvento || '').replace(/^e/i, '').trim();
  if (tp === '110111') return 'Cancelamento';
  if (tp === '110110') return 'Carta de Correção';
  if (tp === '110112') return 'Cancelamento por substituição';
  if (tp === '210200') return 'Confirmação da Operação';
  if (tp === '210210') return 'Ciência da Operação';
  if (tp === '210220') return 'Desconhecimento da Operação';
  if (tp === '210240') return 'Operação não Realizada';
  if (tp === '101101') return 'Cancelamento NFS-e';
  if (tp === '105102') return 'Cancelamento NFS-e por substituição';
  if (tp === '105104') return 'Cancelamento NFS-e deferido';
  if (tp) return `código ${tp}`;
  return 'evento';
}

/** Cancelamento NF-e/NFC-e (e por substituição) — aplica na nota pela chave. */
function isEventoCancelamentoNfe(info) {
  const tp = String(info?.tpEvento || '').replace(/^e/i, '').trim();
  return tp === '110111' || tp === '110112';
}

/**
 * Cancelamento NFS-e (Sistema Nacional / SIEG).
 * Doc SIEG: 101101 · 105102 · 105104. ADN: e101101 etc.
 */
function isEventoCancelamentoNfse(info) {
  const tp = String(info?.tpEvento || '').replace(/^e/i, '').trim();
  return tp === '101101' || tp === '105102' || tp === '105104';
}

/** Qualquer cancelamento que o faturamento sabe aplicar (NF-e ou NFS-e). */
function isEventoCancelamento(info) {
  return isEventoCancelamentoNfe(info) || isEventoCancelamentoNfse(info);
}

/**
 * cStat do retorno do evento (retEvento). Sucesso típico: 135 / 155 / 101.
 * Sem retEvento → assume ok (arquivo de distribuição incompleto ainda pode ser útil).
 */
function cStatRetornoEventoNfe(xmlRaw) {
  const s = String(xmlRaw || '');
  const bloco = s.match(/<(?:\w+:)?retEvento\b[\s\S]*?<\/(?:\w+:)?retEvento>/i);
  const alvo = bloco ? bloco[0] : s;
  const m = alvo.match(/<(?:\w+:)?cStat[^>]*>(\d+)<\//i);
  return m ? m[1].trim() : null;
}

function mensagemErroProcEventoNfe(info) {
  const tipo = nomeEventoNfe(info);
  const chave = (info?.chNFe || info?.chNFSe)
    ? ` Chave: ${info.chNFe || info.chNFSe}.`
    : '';
  if (isEventoCancelamento(info)) {
    return (
      `Evento de ${tipo}: importe junto com o XML da nota (ou depois).`
      + ` O sistema cancela a nota pela chave.${chave}`
    );
  }
  return (
    `Não é nota fiscal — é protocolo de ${tipo} (evento).`
    + ` Use o arquivo da nota da mesma chave; este XML de evento não importa.${chave}`
  );
}

/** Heurística: parece NFS-e (serviço municipal/nacional), não NF-e SEFAZ. */
function isNfseServicoXml(xmlRaw) {
  const s = String(xmlRaw || '');
  if (detectarProcEventoNfe(s)) return false;
  if (isCfeSatXml(s)) return false;
  if (isNfeMercadoriaXml(s)) return false;
  if (/<(?:\w+:)?infNFSe\b/i.test(s)) return true;
  if (/<(?:\w+:)?InfNfse\b/i.test(s)) return true;
  if (/<NOTAS_FISCAIS\b/i.test(s)
    && /<NOTA_FISCAL\b/i.test(s)
    && /<VALOR_SERVICO\b/i.test(s)) return true;
  // Lote ABRASF / portal (ex. ns2:Nfse)
  if (/<(?:\w+:)?Nfse\b/i.test(s) && /<(?:\w+:)?ValorServicos\b/i.test(s)) return true;
  if (/ValorServicos/i.test(s) && /(RazaoSocialPrestador|PrestadorServico|CodigoServico)/i.test(s)) {
    return true;
  }
  if (/meumunicipio\.online|CompNfse|ListaNfse/i.test(s)) return true;
  return /<(?:\w+:)?NFe\b/i.test(s) && /ValorServicos/i.test(s);
}

/**
 * @param {object} parsed — shape de parseNfseXml / parseNfeMercadoriaXml / parseCfeSatXml
 * @param {string} cnpjEmpresa
 * @param {'xml'|'nfe'|'nfce'|'sat'|'sp_txt'|'adn'} formato
 */
function classificarNotaFiscal(parsed, cnpjEmpresa, formato = 'xml') {
  const cnpj = onlyDigits(cnpjEmpresa);
  const prest = onlyDigits(
    parsed?.prestador_doc || parsed?.dados_parseados?.cnpjPrestador || ''
  );
  const toma = onlyDigits(parsed?.tomador_doc || '');
  const comercio = formato === 'nfe' || formato === 'nfce' || formato === 'sat';
  const familia = comercio ? 'comercio' : 'servico';
  const tpNF = String(parsed?.dados_parseados?.tpNF || '').trim();

  function labelComercio(sufixo) {
    if (formato === 'sat') return `Comércio · SAT (CF-e)${sufixo}`;
    if (formato === 'nfce') return `Comércio · NFC-e${sufixo}`;
    if (formato === 'nfe') return `Comércio · NF-e${sufixo}`;
    return `Comércio${sufixo}`;
  }

  if (!cnpj || cnpj.length < 11) {
    return {
      sentido: null,
      familia,
      status: 'erro',
      motivo: 'Empresa sem CNPJ válido no cadastro.',
      contraparteNome: null,
      contraparteDoc: null,
    };
  }

  if (prest && prest === cnpj) {
    // tpNF=0 = NF-e de entrada emitida pela empresa: grava histórico/auditoria,
    // fora da receita (apenas_contabil). Não é erro nem faturamento.
    if (comercio && tpNF === '0') {
      return {
        sentido: 'emitida',
        familia,
        status: 'fora_faturamento',
        motivo:
          'NF-e de entrada (tpNF=0) emitida pela empresa — salva fora do faturamento para auditoria/histórico.',
        contraparteNome: parsed?.tomador_nome || null,
        contraparteDoc: toma || null,
        label: labelComercio(' · entrada'),
        entradaEmitente: true,
      };
    }
    return {
      sentido: 'emitida',
      familia,
      status: null,
      motivo: null,
      contraparteNome: parsed?.tomador_nome || null,
      contraparteDoc: toma || null,
      label: comercio ? labelComercio(' emitido') : 'Serviço emitido',
    };
  }

  if (toma && toma === cnpj) {
    return {
      sentido: 'tomada',
      familia,
      status: null,
      motivo: null,
      contraparteNome: parsed?.prestador_nome || parsed?.dados_parseados?.razaoPrestador || null,
      contraparteDoc: prest || null,
      label: comercio ? labelComercio(' tomado') : 'Serviço tomado',
    };
  }

  if (prest || toma) {
    return {
      sentido: null,
      familia,
      status: 'erro',
      motivo:
        `XML de outro CNPJ (prestador/emitente ${prest || '—'}, tomador/dest ${toma || '—'}). `
        + `Sua empresa: ${cnpj}.`,
      contraparteNome: null,
      contraparteDoc: null,
      label: comercio ? labelComercio(' (outro CNPJ)') : 'Serviço (outro CNPJ)',
    };
  }

  return {
    sentido: 'emitida',
    familia,
    status: 'aviso',
    motivo:
      'Não foi possível confirmar CNPJ do prestador/tomador no XML — revise antes de salvar.',
    contraparteNome: parsed?.tomador_nome || null,
    contraparteDoc: toma || null,
    label: comercio ? labelComercio(' (revisar)') : 'Serviço (revisar)',
  };
}

function extrairDocBloco(xml, tagsBloco) {
  const s = String(xml || '');
  for (const tag of tagsBloco) {
    const bloco = s.match(new RegExp(`<${tag}[\\s\\S]*?<\\/${tag}>`, 'i'))?.[0];
    if (!bloco) continue;
    const doc = onlyDigits(
      (bloco.match(/<(?:CNPJ|CPF|Cnpj|Cpf|CpfCnpj)[^>]*>([\s\S]*?)<\//i) || [])[1] || ''
    );
    if (doc.length >= 11) return doc;
  }
  return null;
}

function extrairNomeTag(xml, names) {
  const s = String(xml || '');
  for (const name of names) {
    const m = s.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i'));
    if (m && m[1] && m[1].trim()) return m[1].trim().replace(/<!\[CDATA\[([\s\S]*?)\]\]>/i, '$1').trim();
  }
  return null;
}

/**
 * Classifica mesmo quando o parse completo falha (ex.: data vazia).
 * Sem fallback genérico: se não for NF-e nem NFS-e, familia/label ficam explícitos.
 */
function inferirTipoXmlBruto(xmlRaw, cnpjEmpresa) {
  const s = String(xmlRaw || '');
  const cnpj = onlyDigits(cnpjEmpresa);

  if (!s.replace(/^\uFEFF/, '').trim()) {
    return {
      sentido: null,
      familia: null,
      status: 'erro',
      motivo: 'Arquivo vazio ou corrompido — exporte novamente no sistema emissor.',
      contraparteNome: null,
      contraparteDoc: null,
      label: 'Arquivo vazio ou corrompido',
      formato: 'arquivo_vazio',
      grupoErro: 'arquivo_vazio',
    };
  }

  const relatorioSegiss = /<data\b/i.test(s)
    && /<header\b[\s\S]*?<column-\d+\b/i.test(s)
    && /<body\b[\s\S]*?<row\b/i.test(s)
    && /SEGISS\s+FISCAL/i.test(s);
  if (relatorioSegiss) {
    return {
      sentido: null,
      familia: null,
      status: 'erro',
      motivo: 'Relatório fiscal SEGISS — não é XML individual de nota. Exporte os XMLs das NFS-e para importar.',
      contraparteNome: null,
      contraparteDoc: null,
      label: 'Relatório fiscal SEGISS',
      formato: 'relatorio_segiss',
      grupoErro: 'relatorio_fiscal',
    };
  }

  const evento = detectarProcEventoNfe(s);
  if (evento) {
    const tipo = nomeEventoNfe(evento);
    return {
      sentido: null,
      familia: null,
      status: 'erro',
      motivo: mensagemErroProcEventoNfe(evento),
      contraparteNome: null,
      contraparteDoc: null,
      label: `Evento: ${tipo}`,
      formato: 'evento_nfe',
      chaveAcesso: evento.chNFe || null,
    };
  }

  // CFeCanc — tratado no faturamento como cancelamento; aqui só rótulo.
  if (/<(?:\w+:)?CFeCanc\b/i.test(s)) {
    const ch = (s.match(/\bchCanc\s*=\s*["'](?:CFe)?(\d{44})["']/i) || [])[1] || null;
    return {
      sentido: null,
      familia: 'comercio',
      status: 'erro',
      motivo: 'Cancelamento de CF-e SAT (CFeCanc/ADC) — o sistema cancela o cupom pela chCanc.',
      contraparteNome: null,
      contraparteDoc: null,
      label: 'SAT: cancelamento',
      formato: 'evento_sat',
      chaveAcesso: ch,
    };
  }

  const extra = detectarModeloFiscalExtra(s);
  if (extra) {
    return {
      sentido: null,
      familia: null,
      status: 'erro',
      motivo: mensagemModeloExtra(extra),
      contraparteNome: null,
      contraparteDoc: null,
      label: extra.label,
      formato: extra.codigo,
      chaveAcesso: null,
    };
  }

  const sat = isCfeSatXml(s);
  const comercio = !sat && isNfeMercadoriaXml(s);
  const nfse = !sat && !comercio && isNfseServicoXml(s);
  if (!sat && !comercio && !nfse) {
    return {
      sentido: null,
      familia: null,
      status: 'erro',
      motivo: 'XML não reconhecido como NFS-e, NF-e/NFC-e nem CF-e SAT.',
      contraparteNome: null,
      contraparteDoc: null,
      label: 'XML não reconhecido',
      formato: 'xml',
      grupoErro: 'formato_nao_compativel',
    };
  }

  const familia = (sat || comercio) ? 'comercio' : 'servico';
  const formato = sat ? 'sat' : (comercio ? 'nfe' : 'xml');

  let prest = null;
  let toma = null;
  let prestNome = null;
  let tomaNome = null;

  if (sat || comercio) {
    prest = extrairDocBloco(s, ['emit']);
    toma = extrairDocBloco(s, ['dest']);
    prestNome = extrairNomeTag(s.match(/<emit[\s\S]*?<\/emit>/i)?.[0] || '', ['xNome', 'xFant']);
    tomaNome = extrairNomeTag(s.match(/<dest[\s\S]*?<\/dest>/i)?.[0] || '', ['xNome']);
  } else {
    prest = extrairDocBloco(s, ['CPFCNPJPrestador', 'Prestador', 'prest']);
    toma = extrairDocBloco(s, ['CPFCNPJTomador', 'Tomador', 'toma', 'dadosTomador']);
    if (!prest) prest = onlyDigits(extrairNomeTag(s, ['CNPJPrestador', 'CnpjPrestador']) || '');
    if (!toma) toma = onlyDigits(extrairNomeTag(s, ['CNPJTomador', 'CPFTomador']) || '');
    prestNome = extrairNomeTag(s, ['RazaoSocialPrestador', 'xNomePrestador']);
    tomaNome = extrairNomeTag(s, ['RazaoSocialTomador', 'NomeTomador', 'xNomeTomador']);
  }

  const fakeParsed = {
    prestador_doc: prest || null,
    tomador_doc: toma || null,
    prestador_nome: prestNome,
    tomador_nome: tomaNome,
    dados_parseados: {
      cnpjPrestador: prest || null,
      razaoPrestador: prestNome,
      tpNF: (sat || comercio)
        ? (String(extrairNomeTag(s, ['tpNF']) || '1').trim() || '1')
        : undefined,
    },
  };

  const classif = classificarNotaFiscal(fakeParsed, cnpj, formato);
  if (!classif.label) {
    classif.label = familia === 'comercio'
      ? (sat ? 'Comércio · SAT (CF-e)' : 'Comércio')
      : 'Serviço';
  }
  return {
    ...classif,
    familia,
    formato,
  };
}

module.exports = {
  onlyDigits,
  isNfseServicoXml,
  classificarNotaFiscal,
  inferirTipoXmlBruto,
  detectarProcEventoNfe,
  mensagemErroProcEventoNfe,
  nomeEventoNfe,
  isEventoCancelamentoNfe,
  isEventoCancelamentoNfse,
  isEventoCancelamento,
  cStatRetornoEventoNfe,
  isCfeSatXml,
};
