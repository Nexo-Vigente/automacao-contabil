/**
 * Faturamento mensal por empresa — import XML NFS-e e lançamentos manuais.
 */
const crypto = require('crypto');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const faturamentoPgdasSync = require('./faturamento-pgdas-sync.service');
const faturamentoImportacao = require('./faturamento-importacao.service');
const faturamentoImportLog = require('./faturamento-import-log.service');

/**
 * Abre a sessão de log com uma rede de segurança extra — mesmo se
 * faturamentoImportLog.abrirSessao lançar de forma síncrona (não só rejeitar
 * a Promise), a importação segue sem log em vez de quebrar. Log é observação
 * pura, nunca pode derrubar nem alterar o resultado da importação.
 */
async function abrirSessaoLogSegura(args) {
  try {
    return await faturamentoImportLog.abrirSessao(args);
  } catch (err) {
    console.warn('[faturamento] log de importação (abrirSessao) falhou (ignorado):', err.message);
    return null;
  }
}
const { parseNfseXml, parseNfseXmlMany, competenciaFromDate, competenciaFromArquivoPath, parseDate } = require('../../utils/nfseXmlParse');
const {
  parseNfeMercadoriaXml,
  parseNfeMercadoriaXmlMany,
  isNfeMercadoriaXml,
  extrairItensCfopDoXml,
} = require('../../utils/nfeMercadoriaXmlParse');
const { parseCfeSatXml, parseCfeSatXmlMany, isCfeSatXml, isCfeCancXml, detectarCfeCanc, detectarCfeCancMany, expandirAdSatSeBase64, semBlocosCanc } = require('../../utils/cfeSatXmlParse');
const {
  detectarModeloFiscalExtra,
  mensagemModeloExtra,
} = require('../../utils/xmlFiscalModelosExtras');
const {
  anexoPorCfop,
  isCfopNaoReceita,
  isCfopDevolucaoVenda,
  rotuloCfop,
} = require('../reforma/reforma-anexo-cfop.service');
const { tipoNaoReceitaCfop } = require('../auditoria-fiscal/af-cfop-tabela');

/** Soma fiscal: receita bruta (sem remessa/transf/baixa). Legado sem coluna → valor_servico. */
const SQL_VALOR_FAT = 'COALESCE(valor_receita, valor_servico)';

/** Ordem e rótulos do bloco “Fora do faturamento” (tela + script). */
const TIPO_FORA_ORDEM = [
  'entrada',
  'devolucao',
  'remessa',
  'transferencia',
  'baixa',
  'retorno',
  'anulacao',
  'simples_faturamento',
  'valor_zero',
  'outros',
];
const TIPO_FORA_LABEL = {
  entrada: 'Entrada (tpNF=0)',
  devolucao: 'Devolução',
  remessa: 'Remessa',
  transferencia: 'Transferência',
  baixa: 'Baixa de estoque',
  retorno: 'Retorno',
  anulacao: 'Anulação de valor',
  simples_faturamento: 'Simples faturamento',
  valor_zero: 'Valor zero',
  outros: 'Outros (fora do fat)',
};

/**
 * Classifica nota só-contábil / fora fat: entrada × devolução × remessa…
 * Usado no resumo, histórico inferior e script da pasta.
 */
function tipoForaFaturamento(nota) {
  const dp = nota?.dadosParseados || nota?.dados_parseados || {};
  const itens = Array.isArray(nota?.itens) && nota.itens.length
    ? nota.itens
    : itensCfopDeFonte(nota);
  if (itens.some((it) => isCfopDevolucaoVenda(it.cfop))) return 'devolucao';
  if (String(dp.tpNF || '').trim() === '0') return 'entrada';
  if (/tpNF\s*=\s*0|NF-e de entrada/i.test(String(nota?.motivoFiscal || nota?.motivo_fiscal || ''))) {
    return 'entrada';
  }
  const pesos = new Map();
  for (const it of itens) {
    const t = tipoNaoReceitaCfop(it.cfop);
    if (!t) continue;
    pesos.set(t, (pesos.get(t) || 0) + (Number(it.valor) || 0));
  }
  if (pesos.size) {
    let best = null;
    let bestV = -1;
    for (const [t, v] of pesos) {
      if (v > bestV || (v === bestV && TIPO_FORA_ORDEM.indexOf(t) < TIPO_FORA_ORDEM.indexOf(best))) {
        best = t;
        bestV = v;
      }
    }
    if (best) return best;
  }
  if ((Number(nota?.valorServico ?? nota?.valor_servico) || 0) <= 0.009) return 'valor_zero';
  return 'outros';
}

function labelTipoFora(tipo) {
  return TIPO_FORA_LABEL[tipo] || TIPO_FORA_LABEL.outros;
}

/** Nota ativa de devolução de venda (CFOP 1202…) — deve abater a receita. */
function isNotaDevolucaoVenda(nota) {
  if (!nota || nota.sentido === 'tomada') return false;
  const sit = String(nota.situacao || 'ativa').toLowerCase();
  if (sit === 'cancelada') return false;
  const itens = Array.isArray(nota.itens) && nota.itens.length
    ? nota.itens
    : itensCfopDeFonte(nota);
  return itens.some((it) => isCfopDevolucaoVenda(it.cfop));
}

/** Opções de persistência a partir da classificação (entrada tpNF=0, etc.). */
function optsImportFromClassif(classif) {
  const entrada = !!classif?.entradaEmitente || classif?.status === 'fora_faturamento';
  if (!entrada) return { sentido: classif?.sentido };
  return {
    sentido: classif?.sentido || 'emitida',
    apenasContabil: true,
    motivoFiscal: classif?.motivo
      || 'NF-e de entrada (tpNF=0) — salva fora do faturamento para auditoria/histórico.',
  };
}

function agruparForaFaturamento(notas) {
  const buckets = new Map();
  for (const tipo of TIPO_FORA_ORDEM) {
    buckets.set(tipo, { tipo, label: labelTipoFora(tipo), qtd: 0, total: 0, notas: [] });
  }
  for (const n of notas || []) {
    const tipo = n.tipoForaFat || tipoForaFaturamento(n);
    if (!buckets.has(tipo)) {
      buckets.set(tipo, { tipo, label: labelTipoFora(tipo), qtd: 0, total: 0, notas: [] });
    }
    const b = buckets.get(tipo);
    const v = Number(n.valorServico) || 0;
    b.qtd += 1;
    b.total = Math.round((b.total + v) * 100) / 100;
    b.notas.push({ ...n, tipoForaFat: tipo });
  }
  return TIPO_FORA_ORDEM
    .map((t) => buckets.get(t))
    .filter((b) => b && b.qtd > 0)
    .concat(
      [...buckets.values()].filter(
        (b) => b.qtd > 0 && !TIPO_FORA_ORDEM.includes(b.tipo),
      ),
    );
}
const {
  isSpTxtExport,
  parseNfseSpTxtExport,
  parseDetalheLine,
  conferirTrailerSpTxt,
} = require('../../utils/nfseSpTxtParse');
const {
  isOsascoCsvExport,
  parseNfseOsascoCsvExport,
  parseDetalheLineOsasco,
} = require('../../utils/nfseOsascoCsvParse');
const {
  isSpCsvExport,
  parseNfseSpCsvExport,
  parseDetalheLineSpCsv,
  conferirTrailerSpCsv,
} = require('../../utils/nfseSpCsvParse');
const {
  classificarNotaFiscal,
  inferirTipoXmlBruto,
  detectarProcEventoNfe,
  mensagemErroProcEventoNfe,
  nomeEventoNfe,
  isEventoCancelamentoNfe,
  isEventoCancelamento,
  cStatRetornoEventoNfe,
} = require('../../utils/xmlFiscalClassificar');
const { isLucroPresumido } = require('../../utils/regimeTributario');
const { sanitizeText } = require('../../utils/sanitize');
const {
  encryptSensitiveFields,
  decryptFaturamentoRow,
  prepareFaturamentoJsonbForDb,
} = require('../../utils/encryptFields');

/**
 * Receita fiscal: por padrão só emitidas. O override cobre documento tomado
 * que comprova devolução de venda por finNFe=4 + referência à venda da empresa.
 */
const SQL_RECEITA_DOCUMENTAL = `COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`;

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * Alguns exports ABRASF antigos não trazem chave/código de verificação. Sem
 * uma identidade estável, o índice parcial de chave não consegue impedir que
 * o mesmo envelope seja reprocessado. A impressão usa somente campos fiscais
 * não sensíveis da própria nota e fica restrita a NFS-e importada.
 */
function garantirChaveNfseSemChave(parsed, origem = 'xml') {
  if (parsed?.chave_acesso || !['xml', 'adn'].includes(String(origem).toLowerCase())) {
    return parsed;
  }
  const numero = String(parsed?.numero_nfse || '').trim();
  const prestador = onlyDigits(parsed?.prestador_doc || parsed?.dados_parseados?.cnpjPrestador || '');
  const competencia = String(parsed?.competencia || '').replace(/\D/g, '').slice(0, 6);
  const emissao = String(parsed?.data_emissao || '').slice(0, 10);
  const tomador = onlyDigits(parsed?.tomador_doc || '');
  const valorCentavos = Math.round(Number(parsed?.valor_servico || 0) * 100);
  if (!numero || !prestador || !competencia) return parsed;
  const base = [prestador, numero, competencia, emissao, tomador, valorCentavos].join('|');
  const hash = crypto.createHash('sha256').update(base).digest('hex').slice(0, 48).toUpperCase();
  return { ...parsed, chave_acesso: `NFSE-FP-${hash}` };
}

function normalizarSentido(v) {
  return String(v || 'emitida').toLowerCase() === 'tomada' ? 'tomada' : 'emitida';
}

/** Família fiscal da nota: comércio (NF-e/NFC-e/SAT) vs serviço (NFS-e e demais). */
function familiaNota(dec) {
  const orig = String(dec?.origem || '').toLowerCase();
  if (orig === 'nfe' || orig === 'nfce' || orig === 'sat') return 'comercio';
  const layout = String(dec?.dados_parseados?.layoutDetectado || '').toLowerCase();
  if (layout === 'nfe' || layout === 'nfce' || layout === 'sat') return 'comercio';
  return 'servico';
}

function isAtiva(nota) {
  return nota.situacao !== 'cancelada';
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * Itens com CFOP a partir de parsed (import) ou dec (banco).
 */
function itensCfopDeFonte(fonte) {
  const dp = fonte?.dados_parseados || fonte?.dadosParseados || {};
  if (Array.isArray(dp.itens) && dp.itens.length) {
    return dp.itens.map((i) => ({
      cfop: String(i.cfop || '').replace(/\D/g, ''),
      valor: Number(i.valor) || 0,
      xProd: i.xProd || null,
      ncm: String(i.ncm || '').replace(/\D/g, '') || null,
    })).filter((i) => i.cfop);
  }
  if (fonte?.xml_conteudo || fonte?.xmlConteudo) {
    return extrairItensCfopDoXml(fonte.xml_conteudo || fonte.xmlConteudo).map((i) => ({
      cfop: i.cfop,
      valor: i.valor,
      xProd: i.xProd,
      ncm: i.ncm || null,
    }));
  }
  return [];
}

/**
 * Avalia receita bruta × CFOP não-receita (remessa, transf, baixa, devolução, entrada).
 * Usado no preview, import e backfill.
 */
function avaliarReceitaFiscal(fonte, { origem = null, valorNotaOverride = null, sentido = 'emitida' } = {}) {
  const valorNota = valorNotaOverride != null
    ? Number(valorNotaOverride) || 0
    : (Number(fonte?.valor_servico ?? fonte?.valorServico) || 0);
  const itens = itensCfopDeFonte(fonte);
  const orig = String(origem || fonte?.origem || fonte?._origemFaturamento || '').toLowerCase();
  const layout = String(fonte?.dados_parseados?.layoutDetectado || '').toLowerCase();
  const comercio = ['nfe', 'nfce', 'sat'].includes(orig)
    || ['nfe', 'nfce', 'sat'].includes(layout);
  const devolucaoRecebidaComprovada = fonte?.dados_parseados?.devolucaoVendaRecebida?.comprovada === true;

  if (devolucaoRecebidaComprovada) {
    return {
      valorNota,
      valorReceita: round2(-Math.abs(valorNota)),
      valorNaoReceita: 0,
      valorDevolucaoVenda: round2(Math.abs(valorNota)),
      cfopsNaoReceita: itensCfopDeFonte(fonte).map((i) => i.cfop).filter(Boolean),
      somenteNaoReceita: false,
      parcialNaoReceita: false,
      abateFaturamento: true,
      temCfop: itensCfopDeFonte(fonte).length > 0,
      comercio: true,
      motivo:
        'Devolução de venda recebida — finNFe=4 e chave referenciada vinculada '
        + 'a uma venda emitida pela empresa; abate a receita no mês da devolução.',
    };
  }

  let naoReceita = 0;
  let devolucaoVenda = 0;
  const cfopsNaoReceita = [];
  const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);

  if (itens.length) {
    for (const it of itens) {
      const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
      if (sentido !== 'tomada' && isCfopDevolucaoVenda(it.cfop)) {
        devolucaoVenda = round2(devolucaoVenda + valorNota * peso);
        if (!cfopsNaoReceita.includes(it.cfop)) cfopsNaoReceita.push(it.cfop);
        continue;
      }
      if (!isCfopNaoReceita(it.cfop)) continue;
      naoReceita = round2(naoReceita + valorNota * peso);
      if (!cfopsNaoReceita.includes(it.cfop)) cfopsNaoReceita.push(it.cfop);
    }
  }

  const receitaPositiva = round2(Math.max(0, valorNota - naoReceita - devolucaoVenda));
  const valorReceita = round2(receitaPositiva - devolucaoVenda);
  const valorZerado = valorNota <= 0.009;
  const abateFaturamento = devolucaoVenda > 0.009;
  const somenteNaoReceita = !abateFaturamento && (
    valorZerado
    || (itens.length > 0 && valorReceita <= 0.009 && naoReceita > 0.009)
  );
  const parcialNaoReceita = !valorZerado && naoReceita > 0.009 && valorReceita > 0.009;
  let motivo = null;
  if (abateFaturamento) {
    motivo =
      'Devolução de venda — abate a receita bruta no mês da devolução '
      + '(Res. CGSN 140/2018 art. 17): '
      + cfopsNaoReceita.slice(0, 8).map((c) => rotuloCfop(c)).join('; ')
      + (cfopsNaoReceita.length > 8 ? '…' : '');
  } else if (valorZerado) {
    motivo = 'Nota com valor zero (ex.: devolução) — fora do faturamento.';
  } else if (cfopsNaoReceita.length) {
    motivo =
      'CFOP não-receita (remessa/transferência/baixa/devolução/entrada) — '
      + 'não entra no faturamento: '
      + cfopsNaoReceita.slice(0, 8).map((c) => rotuloCfop(c)).join('; ')
      + (cfopsNaoReceita.length > 8 ? '…' : '');
  }

  return {
    valorNota,
    valorReceita,
    valorNaoReceita: naoReceita,
    valorDevolucaoVenda: devolucaoVenda,
    cfopsNaoReceita,
    somenteNaoReceita,
    parcialNaoReceita,
    abateFaturamento,
    temCfop: itens.length > 0,
    comercio: !!comercio,
    motivo,
  };
}

/**
 * Classifica a nota por Anexo (CFOP nos itens ou XML).
 * @returns {{ itens: object[], porAnexo: object, anexoPrincipal: string|null, misto: boolean }}
 */
function classificarNotaPorCfop(dec) {
  const itens = itensCfopDeFonte(dec);
  const porAnexo = { I: 0, II: 0 };
  let outros = 0;
  let naoReceita = 0;
  const valorNota = Number(dec?.valor_servico) || 0;
  const somaItens = itens.reduce((s, i) => s + (i.valor || 0), 0);

  if (itens.length) {
    for (const it of itens) {
      const peso = somaItens > 0 ? it.valor / somaItens : 1 / itens.length;
      const fatia = round2(valorNota * peso);
      if (isCfopNaoReceita(it.cfop)) {
        naoReceita = round2(naoReceita + fatia);
        continue;
      }
      const an = anexoPorCfop(it.cfop);
      if (an === 'I' || an === 'II') porAnexo[an] = round2(porAnexo[an] + fatia);
      else outros = round2(outros + fatia);
    }
  } else if (['xml', 'adn'].includes(String(dec?.origem || '').toLowerCase())) {
    // NFS-e / serviço — sem CFOP de mercadoria
    outros = valorNota;
  } else if (['nfe', 'nfce', 'sat'].includes(String(dec?.origem || '').toLowerCase())) {
    // Mercadoria sem CFOP nos itens — varejo (Anexo I), igual NFC-e/SAT
    porAnexo.I = valorNota;
  } else {
    outros = valorNota;
  }

  const i = porAnexo.I;
  const ii = porAnexo.II;
  let anexoPrincipal = null;
  if (i > 0 || ii > 0) {
    anexoPrincipal = i >= ii ? 'I' : 'II';
  }
  const misto = i > 0 && ii > 0;
  const valorReceitaCol = dec?.valor_receita != null ? Number(dec.valor_receita) : null;
  return {
    itens: itens.slice(0, 100),
    porAnexo: { I: i, II: ii, outros, naoReceita },
    anexoPrincipal,
    misto,
    valorReceita: valorReceitaCol != null
      ? valorReceitaCol
      : round2(Math.max(0, valorNota - naoReceita)),
    valorNaoReceita: naoReceita,
  };
}

const { resolverCanal, ROTULOS: ROTULOS_CANAIS, anexarProveniencia, carregarCanaisDoLog } = require('./faturamento-proveniencia');

function resolverTemXml(dec) {
  // Listagem manda só a flag (sem blob). Detalhe (SELECT *) traz xml_conteudo.
  if (Object.prototype.hasOwnProperty.call(dec, 'tem_xml')) return !!dec.tem_xml;
  if (Object.prototype.hasOwnProperty.call(dec, 'xml_conteudo')) return !!dec.xml_conteudo;
  return ['xml', 'nfe', 'nfce', 'sat', 'adn'].includes(String(dec?.origem || '').toLowerCase());
}

function shapeNota(row, { comXml = false } = {}) {
  if (!row) return null;
  const dec = decryptFaturamentoRow(row);
  const classif = classificarNotaPorCfop(dec);
  const dp = dec.dados_parseados || {};
  const out = {
    id: dec.id,
    empresaId: dec.empresa_id,
    competencia: dec.competencia,
    situacao: dec.situacao || 'ativa',
    origem: dec.origem,
    canalImportacao: resolverCanal(dec),
    canalImportacaoRotulo: ROTULOS_CANAIS[resolverCanal(dec)],
    sentido: normalizarSentido(dec.sentido),
    familia: familiaNota(dec),
    numeroNfse: dec.numero_nfse,
    chaveAcesso: dec.chave_acesso,
    dataEmissao: dec.data_emissao,
    dataCompetencia: dec.data_competencia,
    tomadorDoc: dec.tomador_doc,
    tomadorNome: dec.tomador_nome,
    prestadorDoc: dp.prestador_doc || dp.prestadorDoc || dp.cnpjPrestador || null,
    prestadorNome: dp.prestador_nome || dp.prestadorNome || dp.razaoPrestador || null,
    descricaoServico: dec.descricao_servico,
    valorServico: dec.valor_servico != null ? Number(dec.valor_servico) : 0,
    valorReceita: classif.valorReceita,
    valorNaoReceita: classif.valorNaoReceita || 0,
    valorIss: dec.valor_iss != null ? Number(dec.valor_iss) : null,
    valorLiquido: dec.valor_liquido != null ? Number(dec.valor_liquido) : null,
    aliquotaIss: dec.aliquota_iss != null ? Number(dec.aliquota_iss) : null,
    codigoServico: dec.codigo_servico,
    temXml: resolverTemXml(dec),
    dadosParseados: {
      ...dp,
      naturezaOperacao: dp.naturezaOperacao || null,
      itens: classif.itens,
    },
    itens: classif.itens,
    porAnexo: classif.porAnexo,
    anexoPrincipal: classif.anexoPrincipal,
    anexoMisto: classif.misto,
    apenasContabil: !!dec.apenas_contabil,
    impactaFaturamento: dec.impacta_faturamento == null
      ? normalizarSentido(dec.sentido) === 'emitida'
      : !!dec.impacta_faturamento,
    motivoFiscal: dec.motivo_fiscal || null,
    criadoEm: dec.criado_em,
  };
  if (out.apenasContabil) {
    out.tipoForaFat = tipoForaFaturamento(out);
    out.tipoForaFatLabel = labelTipoFora(out.tipoForaFat);
  }
  if (comXml) {
    out.xmlConteudo = dec.xml_conteudo || null;
  }
  return out;
}

function encryptNotaPayload(parsed, conteudoBruto) {
  const payload = {
    tomador_nome: parsed.tomador_nome ? sanitizeText(parsed.tomador_nome, 500) : null,
    descricao_servico: parsed.descricao_servico ? sanitizeText(parsed.descricao_servico, 4000) : null,
    xml_conteudo: conteudoBruto ? String(conteudoBruto).slice(0, 500000) : null,
    dados_parseados: JSON.stringify(parsed.dados_parseados || {}),
  };
  const enc = encryptSensitiveFields('empresa_faturamento_notas', payload);
  enc.dados_parseados = prepareFaturamentoJsonbForDb(enc.dados_parseados);
  return enc;
}

function encryptNotaManualCampos({ tomadorNome, descricaoServico, dadosParseados }) {
  const payload = {
    tomador_nome: tomadorNome ? sanitizeText(tomadorNome, 500) : null,
    descricao_servico: descricaoServico ? sanitizeText(descricaoServico, 4000) : null,
    dados_parseados: JSON.stringify(dadosParseados || {}),
  };
  const enc = encryptSensitiveFields('empresa_faturamento_notas', payload);
  enc.dados_parseados = prepareFaturamentoJsonbForDb(enc.dados_parseados);
  return enc;
}

async function assertEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  return empresa;
}

/**
 * JWT traz user_id do banco CENTRAL; a FK de
 * `empresa_faturamento_notas.user_id` aponta para `users` do TENANT.
 * Se o id não existir no tenant → NULL (coluna nullable / ON DELETE SET NULL).
 */
const { resolveUserIdParaNota } = require('./faturamento-user-fk');

function isTodos(v) {
  return !v || v === 'todos' || v === 'all';
}

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || !m || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

function buildFiltroConsulta(ano, mes, { competenciaMaxima = null } = {}) {
  const filtroAno = isTodos(ano) ? 'todos' : String(ano);
  const filtroMes = isTodos(mes) ? 'todos' : String(Number(mes));

  const where = ['empresa_id = $1'];
  const params = [];
  let idx = 2;

  if (!isTodos(ano) && !isTodos(mes)) {
    const competencia = competenciaParam(ano, mes);
    if (!competencia) {
      const err = new Error('Ano/mês inválidos.');
      err.status = 400;
      throw err;
    }
    where.push(`competencia = $${idx++}`);
    params.push(competencia);
  } else if (!isTodos(ano)) {
    where.push(`competencia LIKE $${idx++}`);
    params.push(`${filtroAno}%`);
  } else if (!isTodos(mes)) {
    where.push(`RIGHT(competencia, 2) = $${idx++}`);
    params.push(String(filtroMes).padStart(2, '0'));
  }

  if (competenciaMaxima) {
    where.push(`competencia <= $${idx++}`);
    params.push(String(competenciaMaxima));
  }

  return { where: where.join(' AND '), params, filtroAno, filtroMes };
}

function labelPeriodo(filtroAno, filtroMes) {
  if (filtroAno === 'todos' && filtroMes === 'todos') return 'Todo o histórico';
  if (filtroAno !== 'todos' && filtroMes === 'todos') return `Ano ${filtroAno}`;
  if (filtroAno === 'todos' && filtroMes !== 'todos') {
    const meses = ['', 'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    return `${meses[Number(filtroMes)] || filtroMes} (todos os anos)`;
  }
  const meses = ['', 'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  return `${meses[Number(filtroMes)] || filtroMes}/${filtroAno}`;
}

/** Última competência com nota (AAAAMM) — leve, sem XML. */
async function ultimaCompetencia(userId, empresaId, { competenciaMaxima = null } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const r = await pool.query(
    `SELECT MAX(competencia) AS competencia
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia IS NOT NULL
        AND BTRIM(competencia) <> ''
        ${competenciaMaxima ? 'AND competencia <= $2' : ''}`,
    competenciaMaxima ? [empresaId, competenciaMaxima] : [empresaId]
  );
  let comp = String(r.rows[0]?.competencia || '').replace(/\D/g, '').slice(0, 6);

  if (comp.length !== 6) {
    const z = await pool.query(
      `SELECT MAX(competencia) AS competencia
         FROM empresa_faturamento_importacao
        WHERE empresa_id = $1
          AND competencia IS NOT NULL
          AND BTRIM(competencia) <> ''
          ${competenciaMaxima ? 'AND competencia <= $2' : ''}`,
      competenciaMaxima ? [empresaId, competenciaMaxima] : [empresaId]
    );
    comp = String(z.rows[0]?.competencia || '').replace(/\D/g, '').slice(0, 6);
  }

  if (comp.length !== 6) {
    return { empresaId: Number(empresaId), competencia: null, ano: null, mes: null };
  }

  return {
    empresaId: Number(empresaId),
    competencia: comp,
    ano: comp.slice(0, 4),
    mes: String(Number(comp.slice(4, 6))),
  };
}

const MES_ABREV_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** 12 competências fechadas antes do mês corrente (mesmo recorte do botão RBT12 na UI). */
function janelaRbt12Competencias(hoje = new Date()) {
  const comps = [];
  for (let i = 12; i >= 1; i -= 1) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    comps.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return comps;
}

function rotuloCompetenciaPt(comp) {
  const c = String(comp || '').replace(/\D/g, '').slice(0, 6);
  if (c.length !== 6) return String(comp || '');
  const m = Number(c.slice(4, 6));
  if (m < 1 || m > 12) return c;
  return `${MES_ABREV_PT[m - 1]}/${c.slice(0, 4)}`;
}

/** Competências AAAAMM cobertas por um intervalo de datas (inclusive). */
function competenciasNoIntervalo(dataInicio, dataFim) {
  const ini = String(dataInicio || '').slice(0, 10);
  const fim = String(dataFim || '').slice(0, 10);
  const mIni = ini.match(/^(\d{4})-(\d{2})/);
  const mFim = fim.match(/^(\d{4})-(\d{2})/);
  if (!mIni || !mFim) return [];
  let y = Number(mIni[1]);
  let m = Number(mIni[2]);
  const yF = Number(mFim[1]);
  const mF = Number(mFim[2]);
  if (!y || !m || m < 1 || m > 12 || !yF || !mF || mF < 1 || mF > 12) return [];
  const out = [];
  while (y < yF || (y === yF && m <= mF)) {
    out.push(`${y}${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/**
 * Cobertura RBT12 no lote SIEG: meses da janela já **lidos no Cofre**
 * (auditoria `sieg_audit_passo`: contar / pular_tipo / baixar_pagina em emitidas).
 * Não olha nota nem faturamento — serve só pra saber “já varri RBT12 nesta empresa?”.
 */
async function coberturaRbt12Lote(_userId, { hoje = new Date() } = {}) {
  const comps = janelaRbt12Competencias(hoje);
  const total = comps.length;
  const compsSet = new Set(comps);
  const janela = {
    inicio: comps[0],
    fim: comps[comps.length - 1],
    total,
    competencias: comps,
    rotulos: comps.map(rotuloCompetenciaPt),
  };

  const porEmpresa = {};
  const ensure = (empresaId) => {
    const key = String(empresaId);
    if (!porEmpresa[key]) porEmpresa[key] = { buscado: new Set() };
    return porEmpresa[key];
  };
  const marcarIntervalo = (empresaId, ini, fim) => {
    if (!ini || !fim) return;
    const bucket = ensure(empresaId);
    for (const c of competenciasNoIntervalo(ini, fim)) {
      if (compsSet.has(c)) bucket.buscado.add(c);
    }
  };

  try {
    // Fonte correta: trilha de auditoria (inclui “nada no Cofre” = pular_tipo).
    const auditR = await pool.query(
      `SELECT empresa_id,
              COALESCE(pedido->>'inicio', pedido#>>'{pedido,inicio}') AS ini,
              COALESCE(pedido->>'fim', pedido#>>'{pedido,fim}') AS fim
         FROM sieg_audit_passo
        WHERE passo IN ('contar', 'pular_tipo', 'baixar_pagina')
          AND sentido = 'saida'
          AND job_id NOT LIKE 'preview-%'
          AND COALESCE(pedido->>'inicio', pedido#>>'{pedido,inicio}') IS NOT NULL
          AND COALESCE(pedido->>'fim', pedido#>>'{pedido,fim}') IS NOT NULL`,
    );
    for (const row of auditR.rows) {
      marcarIntervalo(row.empresa_id, row.ini, row.fim);
    }
  } catch (err) {
    console.warn('[faturamento] cobertura RBT12: sieg_audit_passo indisponível:', err.message);
  }

  try {
    // Job RBT12 concluído (inicio→fim sem abort): marca o período pedido inteiro.
    const jobsR = await pool.query(
      `SELECT a.empresa_id,
              a.pedido->>'inicio' AS ini,
              a.pedido->>'fim' AS fim
         FROM sieg_audit_passo a
         JOIN sieg_audit_passo f
           ON f.job_id = a.job_id AND f.passo = 'fim'
        WHERE a.passo = 'inicio'
          AND a.job_id NOT LIKE 'preview-%'
          AND a.pedido->>'inicio' IS NOT NULL
          AND a.pedido->>'fim' IS NOT NULL
          AND COALESCE((f.resposta->>'abortado')::boolean, false) = false`,
    );
    for (const row of jobsR.rows) {
      marcarIntervalo(row.empresa_id, row.ini, row.fim);
    }
  } catch (err) {
    console.warn('[faturamento] cobertura RBT12: jobs inicio/fim indisponíveis:', err.message);
  }

  const out = {};
  const empIds = new Set([
    ...Object.keys(porEmpresa),
    ...(await pool.query('SELECT id FROM empresas')).rows.map((r) => String(r.id)),
  ]);

  for (const empKey of empIds) {
    const raw = porEmpresa[empKey] || { buscado: new Set() };
    const mesesBuscado = [];
    const mesesNaoBuscado = [];
    for (const c of comps) {
      if (raw.buscado.has(c)) mesesBuscado.push(c);
      else mesesNaoBuscado.push(c);
    }
    const buscadoN = mesesBuscado.length;
    out[empKey] = {
      total,
      buscado: buscadoN,
      buscadoTxt: `${buscadoN}/${total}`,
      meses: { buscado: mesesBuscado, naoBuscado: mesesNaoBuscado },
      rotulos: {
        buscado: mesesBuscado.map(rotuloCompetenciaPt),
        naoBuscado: mesesNaoBuscado.map(rotuloCompetenciaPt),
      },
    };
  }

  return { janela, porEmpresa: out };
}

async function listarMes(userId, empresaId, ano, mes, { competenciaMaxima = null } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const { where, params, filtroAno, filtroMes } = buildFiltroConsulta(ano, mes, { competenciaMaxima });

  // Sem xml_conteudo na listagem: em empresa grande (~50k notas) o blob estoura
  // a heap do Node e o Nginx devolve 502 ao abrir/recarregar o faturamento.
  // XML bruto só em buscarNota (detalhe). Flag tem_xml para o botão "Ver XML".
  const r = await pool.query(
    `SELECT id, empresa_id, user_id, competencia, origem, situacao, sentido,
            numero_nfse, chave_acesso, data_emissao, data_competencia,
            tomador_doc, tomador_nome, descricao_servico,
            valor_servico, valor_receita, valor_iss, valor_liquido, aliquota_iss, codigo_servico,
            apenas_contabil, impacta_faturamento, motivo_fiscal, criado_em,
            dados_parseados,
            (xml_conteudo IS NOT NULL AND BTRIM(xml_conteudo::text) <> '') AS tem_xml
       FROM empresa_faturamento_notas
     WHERE ${where}
     ORDER BY competencia DESC, data_emissao DESC NULLS LAST, id DESC`,
    [empresaId, ...params]
  );

  // Notas "só contábil" (ex.: Pix/OFX): ficam na Contabilidade, mas NÃO aparecem no Faturamento
  // (o contador não quer vê-las como receita/faturamento). Não são apagadas — só ocultadas aqui.
  const notasTodas = (await carregarCanaisDoLog(pool, empresaId, r.rows)).map(shapeNota);
  const soContabilTodas = notasTodas.filter((n) => n.apenasContabil);
  const notasBrutas = notasTodas.filter((n) => !n.apenasContabil);
  const tomadasTodas = notasBrutas.filter((n) => !n.impactaFaturamento);
  const notas = notasBrutas.filter((n) => n.impactaFaturamento);
  const soContabilAtivas = soContabilTodas.filter(isAtiva);
  const soContabil = {
    qtd: soContabilAtivas.length,
    total: Math.round(soContabilAtivas.reduce((s, n) => s + (n.valorServico || 0), 0) * 100) / 100,
  };
  const notasAtivas = notas.filter(isAtiva);
  const tomadasAtivas = tomadasTodas.filter(isAtiva);
  const ativasServico = notasAtivas.filter((n) => n.familia !== 'comercio');
  const ativasComercio = notasAtivas.filter((n) => n.familia === 'comercio');
  const valorFatNota = (n) => (n.valorReceita != null ? Number(n.valorReceita) : Number(n.valorServico) || 0);
  const totalServicosNfse = Math.round(ativasServico.reduce((s, n) => s + valorFatNota(n), 0) * 100) / 100;
  let totalComercio = Math.round(ativasComercio.reduce((s, n) => s + valorFatNota(n), 0) * 100) / 100;
  // Notas 1202 já importadas como só-contábil: ainda não têm valor_receita negativo.
  // Abate na hora pra o total bater com o PGDAS sem exigir reimport.
  const jaNoFatNegativo = (n) => Number(n.valorReceita) < -0.009 && !n.apenasContabil;
  const abateAntigo = notasTodas.filter((n) => isAtiva(n) && isNotaDevolucaoVenda(n) && !jaNoFatNegativo(n));
  const totalAbateDev = Math.round(
    abateAntigo.reduce((s, n) => s + (Number(n.valorServico) || 0), 0) * 100
  ) / 100;
  if (totalAbateDev > 0.009) {
    totalComercio = Math.round((totalComercio - totalAbateDev) * 100) / 100;
  }
  const totalServico = Math.round((totalServicosNfse + totalComercio) * 100) / 100;
  const totalIss = notasAtivas.reduce((s, n) => s + (n.valorIss || 0), 0);
  const tomadasResumo = {
    qtd: tomadasAtivas.length,
    total: Math.round(tomadasAtivas.reduce((s, n) => s + (n.valorServico || 0), 0) * 100) / 100,
    notas: tomadasTodas,
  };
  const qtdXml = notas.filter((n) => n.origem === 'xml' || n.origem === 'adn').length;
  const qtdNfe = notas.filter((n) => n.origem === 'nfe' || n.origem === 'nfce' || n.origem === 'sat').length;
  const qtdManual = notas.filter((n) => n.origem === 'manual').length;
  const qtdPgdas = notas.filter((n) => n.origem === 'pgdas').length;
  // Fantasma ADC = Id do CFeCanc gravado como “venda” e depois anulado — NÃO é
  // cancelamento de cupom real. Contar isso infla qtd/R$ (ex.: 0051 14/2503 vs 9/1281).
  const ehFantasmaAdcAnulado = (n) => (
    /Anulada:\s*XML era CFeCanc\/ADC/i.test(String(n.motivoFiscal || ''))
  );
  // Canceladas: pega em notasTodas (não só notasBrutas). Devolução/CFOP não-receita
  // fica apenas_contabil=true; se filtrar isso, some cancel real (ex. 0053 R$ 411,04).
  const canceladasBrutas = notasTodas.filter(
    (n) => n.situacao === 'cancelada' && !ehFantasmaAdcAnulado(n),
  );
  const qtdCanceladas = canceladasBrutas.length;
  const totalCanceladas = Math.round(
    canceladasBrutas.reduce((s, n) => s + (Number(n.valorServico) || 0), 0) * 100
  ) / 100;

  // Fora fat / Entrada: emitida ativa com apenas_contabil (histórico, fora da receita).
  // Não mistura tomada nem fantasma ADC. Entrada (tpNF=0) fica em card próprio.
  const foraFatAtivas = soContabilTodas.filter(
    (n) => isAtiva(n) && n.sentido !== 'tomada' && !ehFantasmaAdcAnulado(n),
  ).map((n) => ({
    ...n,
    tipoForaFat: n.tipoForaFat || tipoForaFaturamento(n),
    tipoForaFatLabel: n.tipoForaFatLabel || labelTipoFora(n.tipoForaFat || tipoForaFaturamento(n)),
  }));
  const entradasAtivas = foraFatAtivas.filter((n) => n.tipoForaFat === 'entrada');
  const foraFatCfopAtivas = foraFatAtivas.filter((n) => n.tipoForaFat !== 'entrada');
  const sumQtdTotal = (lista) => ({
    qtd: lista.length,
    total: Math.round(lista.reduce((s, n) => s + (Number(n.valorServico) || 0), 0) * 100) / 100,
  });
  const foraFat = sumQtdTotal(foraFatCfopAtivas);
  const entradas = sumQtdTotal(entradasAtivas);
  const foraFatPorTipo = agruparForaFaturamento(foraFatAtivas);

  const competenciasUnicas = [...new Set(notasAtivas.map((n) => n.competencia))];

  let importacaoConfirmada = null;
  if (!isTodos(ano) && !isTodos(mes)) {
    const comp = competenciaParam(ano, mes);
    if (comp) {
      importacaoConfirmada = await faturamentoImportacao.buscarImportacao(empresaId, comp);
    }
  }

  // Meses IMPORTADOS-ZERADOS (sem nota, mas com prova de consulta ao ADN) — para aparecerem
  // na árvore como "sem faturamento (importado)", já que não há nota que os coloque lá.
  const impZeradas = await pool.query(
    `SELECT competencia, origem, qtd_notas, metadados, confirmado_em
       FROM empresa_faturamento_importacao
      WHERE empresa_id = $1 AND qtd_notas = 0
      ORDER BY competencia DESC`,
    [empresaId]
  );
  const compsComNota = new Set(notas.map((n) => n.competencia));
  const importacoesZeradas = impZeradas.rows
    .filter((row) => {
      const comp = String(row.competencia);
      if (compsComNota.has(comp)) return false; // já tem nota → não é "zerado"
      if (competenciaMaxima && comp > competenciaMaxima) return false;
      if (filtroAno !== 'todos' && comp.slice(0, 4) !== String(filtroAno)) return false;
      if (filtroMes !== 'todos' && Number(comp.slice(4, 6)) !== Number(filtroMes)) return false;
      return true;
    })
    .map((row) => ({
      competencia: String(row.competencia),
      origem: row.origem,
      confirmadoEm: row.confirmado_em,
    }));

  return {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
    },
    filtro: {
      ano: filtroAno,
      mes: filtroMes,
      periodoLabel: labelPeriodo(filtroAno, filtroMes),
    },
    competencia: competenciasUnicas.length === 1 ? competenciasUnicas[0] : null,
    ano: filtroAno === 'todos' ? null : Number(filtroAno),
    mes: filtroMes === 'todos' ? null : Number(filtroMes),
    resumo: {
      totalServico,
      totalServicosNfse,
      totalComercio,
      totalIss: Math.round(totalIss * 100) / 100,
      quantidadeNotas: notasAtivas.length,
      quantidadeServico: ativasServico.length,
      quantidadeComercio: ativasComercio.length,
      quantidadeCanceladas: qtdCanceladas,
      totalCanceladas,
      quantidadeXml: qtdXml,
      quantidadeNfe: qtdNfe,
      quantidadeManual: qtdManual,
      quantidadePgdas: qtdPgdas,
      competencias: competenciasUnicas.length,
      importacaoConfirmada: !!importacaoConfirmada && !importacaoConfirmada.metadados?.parcial,
      importacao: importacaoConfirmada
        ? {
            competencia: importacaoConfirmada.competencia,
            origem: importacaoConfirmada.origem,
            qtdNotas: importacaoConfirmada.qtd_notas,
            totalServico: Number(importacaoConfirmada.total_servico) || 0,
            confirmadoEm: importacaoConfirmada.confirmado_em,
            zerado: !!(importacaoConfirmada.metadados?.zerado),
            parcial: !!(importacaoConfirmada.metadados?.parcial),
          }
        : null,
      soContabil,
      foraFat,
      entradas,
      foraFatPorTipo: foraFatPorTipo.map(({ tipo, label, qtd, total }) => ({
        tipo, label, qtd, total,
      })),
      tomadas: {
        qtd: tomadasResumo.qtd,
        total: tomadasResumo.total,
      },
    },
    notas,
    tomadas: tomadasResumo.notas,
    foraFaturamento: foraFatAtivas,
    foraFatPorTipo,
    importacoesZeradas,
  };
}

async function resumoCurvas(userId, empresaId, meses = 6, ano = 'todos', { competenciaMaxima = null } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const n = Math.min(Math.max(Number(meses) || 6, 3), 24);
  const where = ['empresa_id = $1'];
  const params = [empresaId];
  let idx = 2;

  if (!isTodos(ano)) {
    where.push(`competencia LIKE $${idx++}`);
    params.push(`${String(ano)}%`);
  }

  if (competenciaMaxima) {
    where.push(`competencia <= $${idx++}`);
    params.push(String(competenciaMaxima));
  }

  params.push(n);

  where.push(`situacao = 'ativa'`);
  where.push('COALESCE(apenas_contabil, false) = false'); // só-contábil não entra nas curvas de faturamento
  where.push(SQL_RECEITA_DOCUMENTAL); // tomada comum = despesa; devolução comprovada = redutor

  const r = await pool.query(
    `SELECT competencia,
            COUNT(*)::int AS qtd,
            COALESCE(SUM(${SQL_VALOR_FAT}), 0)::numeric AS total
     FROM empresa_faturamento_notas
     WHERE ${where.join(' AND ')}
     GROUP BY competencia
     ORDER BY competencia DESC
     LIMIT $${idx}`,
    params
  );

  const pontos = r.rows
    .map((row) => ({
      competencia: row.competencia,
      ano: Number(String(row.competencia).slice(0, 4)),
      mes: Number(String(row.competencia).slice(4, 6)),
      total: Number(row.total),
      quantidade: row.qtd,
    }))
    .reverse();

  return { empresaId, pontos };
}

function round2Imposto(valor) {
  return Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
}

function anexosManuais(valor) {
  let lista = valor;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch (_) { lista = []; }
  }
  if (!Array.isArray(lista)) return [];
  return [...new Set(lista.map((item) => String(item || '').trim().toUpperCase()).filter(Boolean))];
}

function mesesAntesDe(ano, mes, quantidade) {
  const lista = [];
  let cursorAno = Number(ano);
  let cursorMes = Number(mes);
  for (let indice = 0; indice < quantidade; indice += 1) {
    const data = new Date(cursorAno, cursorMes - 2, 1);
    cursorAno = data.getFullYear();
    cursorMes = data.getMonth() + 1;
    lista.push(competenciaParam(cursorAno, cursorMes));
  }
  return lista;
}

/** DAS do Simples e tributos federais do Lucro Presumido, com as fórmulas da reforma. */
async function impostosCarteira(empresas, ano, mes) {
  const vazio = {
    competencia: competenciaParam(ano, mes),
    das: { mes: 0, ano: 0, empresas: 0 },
    presumido: { mes: 0, ano: 0, empresas: 0 },
    totalAno: 0,
  };
  const ids = empresas.map((empresa) => empresa.id).filter(Boolean);
  const chaveMes = competenciaParam(ano, mes);
  if (!ids.length || !chaveMes) return vazio;

  const mesesDoAno = [chaveMes, ...mesesAntesDe(ano, mes, 11)];
  const janela = [chaveMes, ...mesesAntesDe(ano, mes, 23)];
  let anexosPorId = new Map();
  try {
    const cadastro = await pool.query(
      `SELECT id, anexos_simples_manual FROM empresas WHERE id = ANY($1::int[])`,
      [ids]
    );
    anexosPorId = new Map(cadastro.rows.map((row) => [Number(row.id), anexosManuais(row.anexos_simples_manual)]));
  } catch (_) {
    anexosPorId = new Map();
  }

  const receitas = await pool.query(
    `SELECT empresa_id, competencia,
            COALESCE(SUM(${SQL_VALOR_FAT}) FILTER (WHERE origem IN ('nfe', 'nfce', 'sat')), 0)::float AS comercio,
            COALESCE(SUM(${SQL_VALOR_FAT}) FILTER (WHERE origem IS NULL OR origem NOT IN ('nfe', 'nfce', 'sat')), 0)::float AS servico
     FROM empresa_faturamento_notas
     WHERE empresa_id = ANY($1::int[])
       AND situacao = 'ativa'
       AND COALESCE(apenas_contabil, false) = false
       AND ${SQL_RECEITA_DOCUMENTAL}
       AND competencia = ANY($2::text[])
     GROUP BY empresa_id, competencia`,
    [ids, janela]
  );

  const porEmpresa = new Map();
  for (const row of receitas.rows) {
    const id = Number(row.empresa_id);
    if (!porEmpresa.has(id)) porEmpresa.set(id, new Map());
    porEmpresa.get(id).set(String(row.competencia), {
      comercio: Number(row.comercio) || 0,
      servico: Number(row.servico) || 0,
    });
  }

  const reformaSim = require('../reforma/reforma-simulacao.service');
  const calculadoraLp = require('../reforma/lucro-presumido-v3/calculadora');
  const das = { mes: 0, ano: 0, empresas: 0 };
  const presumido = { mes: 0, ano: 0, empresas: 0 };

  function impostoDaCompetencia(empresa, meses, chave) {
    const atual = meses.get(chave) || { comercio: 0, servico: 0 };
    const receitaMes = round2Imposto(atual.comercio + atual.servico);
    if (receitaMes <= 0) return 0;
    const regime = String(empresa.regime_tributario || '');
    const anoChave = Number(String(chave).slice(0, 4));
    const mesChave = Number(String(chave).slice(4, 6));

    if (regime === 'simples_nacional') {
      const anexos = anexosPorId.get(Number(empresa.id)) || [];
      if (anexos.length !== 1) return 0;
      const rbt12 = round2Imposto(mesesAntesDe(anoChave, mesChave, 12).reduce((soma, anterior) => {
        const ponto = meses.get(anterior) || { comercio: 0, servico: 0 };
        return soma + ponto.comercio + ponto.servico;
      }, 0));
      if (rbt12 <= 0) return 0;
      const { aliquotaEfetiva } = reformaSim.aliquotaEfetivaSimples(rbt12, anexos[0]);
      return round2Imposto((aliquotaEfetiva / 100) * receitaMes);
    }

    if (regime !== 'lucro_presumido') return 0;
    const soComercio = atual.servico <= 0.009;
    const soServico = atual.comercio <= 0.009;
    if (!soComercio && !soServico) return 0;
    const centavos = Math.round(receitaMes * 100);
    const calculo = calculadoraLp.calcularTributosFederaisAtuais({
      parcelas: [{
        linhaId: 'carteira',
        categoriaId: soComercio ? 'venda_industria_rural_regra_geral' : 'servico_regra_geral',
        receitaCentavos: centavos,
        presuncaoIrpjBp: soComercio ? 800 : 3200,
        presuncaoCsllBp: soComercio ? 1200 : 3200,
      }],
      receitasMensaisCentavos: [centavos],
      mesesPeriodo: 1,
      competencia: chave,
    });
    return round2Imposto(Number(calculo.totalCentavos) / 100);
  }

  for (const empresa of empresas) {
    const meses = porEmpresa.get(Number(empresa.id));
    if (!meses) continue;
    const regime = String(empresa.regime_tributario || '');
    const destino = regime === 'simples_nacional' ? das : (regime === 'lucro_presumido' ? presumido : null);
    if (!destino) continue;
    let entrou = false;
    for (const chave of mesesDoAno) {
      const valor = impostoDaCompetencia(empresa, meses, chave);
      if (valor <= 0) continue;
      destino.ano = round2Imposto(destino.ano + valor);
      if (chave === chaveMes) destino.mes = round2Imposto(destino.mes + valor);
      entrou = true;
    }
    if (entrou) destino.empresas += 1;
  }

  return {
    competencia: chaveMes,
    das,
    presumido,
    totalAno: round2Imposto(das.ano + presumido.ano),
  };
}

async function resumoCarteira(userId, ano, mes, empresaId) {
  let empresas = await empresasService.listarFiscais(userId);
  const somenteId = Number(empresaId);
  if (Number.isInteger(somenteId) && somenteId > 0) {
    empresas = empresas.filter((empresa) => Number(empresa.id) === somenteId);
  }
  const ids = empresas.map((empresa) => empresa.id).filter(Boolean);
  const fimData = new Date(Number(ano) || new Date().getFullYear(), (Number(mes) || 1) - 1, 1);
  const fim = competenciaParam(fimData.getFullYear(), fimData.getMonth() + 1);
  if (!ids.length || !fim) return { pontos: [], impostos: null };
  const r = await pool.query(
    `SELECT competencia,
            COUNT(DISTINCT empresa_id)::int AS empresas,
            COALESCE(SUM(${SQL_VALOR_FAT}), 0)::float AS total
     FROM empresa_faturamento_notas
     WHERE empresa_id = ANY($1::int[])
       AND situacao = 'ativa'
       AND COALESCE(apenas_contabil, false) = false
       AND ${SQL_RECEITA_DOCUMENTAL}
       AND competencia <= $2
     GROUP BY competencia
     ORDER BY competencia`,
    [ids, fim]
  );
  const pontos = r.rows.map((row) => ({
    competencia: String(row.competencia),
    total: Number(row.total) || 0,
    empresas: Number(row.empresas) || 0,
  }));
  let impostos = null;
  try {
    let baseAno = fimData.getFullYear();
    let baseMes = fimData.getMonth() + 1;
    for (let indice = 0; indice < 18; indice += 1) {
      const chave = competenciaParam(baseAno, baseMes);
      const ponto = pontos.find((item) => String(item.competencia) === chave);
      if ((Number(ponto?.total) || 0) > 0) break;
      const anterior = new Date(baseAno, baseMes - 2, 1);
      baseAno = anterior.getFullYear();
      baseMes = anterior.getMonth() + 1;
    }
    impostos = await impostosCarteira(empresas, baseAno, baseMes);
  } catch (err) {
    console.warn('[faturamento] impostos da carteira indisponíveis:', err.message);
  }
  return { pontos, impostos };
}

async function notaJaImportada(empresaId, chaveAcesso) {
  if (!chaveAcesso) return false;
  const dup = await pool.query(
    `SELECT id FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND chave_acesso = $2`,
    [empresaId, chaveAcesso]
  );
  return dup.rowCount > 0;
}

/** tpEmis=1 = emissão normal; demais = contingência (FS, EPEC, off-line NFC-e…). */
function ehEmissaoNormalMercadoria(tpEmis) {
  return String(tpEmis || '1').trim() === '1';
}

function fingerprintMercadoria(parsed) {
  const dp = parsed?.dados_parseados || {};
  const emit = onlyDigits(parsed?.prestador_doc || dp.cnpjPrestador || '');
  const serie = String(dp.serie ?? '1').replace(/\D/g, '') || '1';
  const numero = String(parsed?.numero_nfse || '').replace(/\D/g, '');
  const competencia = String(parsed?.competencia || '').replace(/\D/g, '').slice(0, 6);
  if (!emit || !numero || competencia.length !== 6) return null;
  return `${emit}|${serie}|${numero}|${competencia}`;
}

/**
 * Contingência × autorizada (mesmo cupom, chaves diferentes).
 * Retorna null | { tipo:'duplicada', motivo } | { tipo:'substituir', row, motivo }.
 */
async function resolverConflitoMercadoria(empresaId, parsed, db = pool) {
  const origem = String(parsed?._origemFaturamento || parsed?.dados_parseados?.layoutDetectado || '').toLowerCase();
  if (origem !== 'nfe' && origem !== 'nfce') return null;

  const dp = parsed.dados_parseados || {};
  const fp = fingerprintMercadoria(parsed);
  if (!fp) return null;

  const numero = String(parsed.numero_nfse || '').replace(/\D/g, '');
  const competencia = String(parsed.competencia || '').replace(/\D/g, '').slice(0, 6);
  const r = await db.query(
    `SELECT * FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND numero_nfse = $2
        AND competencia = $3
        AND origem IN ('nfe', 'nfce')
        AND situacao IS DISTINCT FROM 'cancelada'`,
    [empresaId, numero, competencia]
  );
  if (!r.rowCount) return null;

  const emitNovo = onlyDigits(parsed.prestador_doc || dp.cnpjPrestador || '');
  const serieNova = String(dp.serie ?? '1').replace(/\D/g, '') || '1';
  const novoNormal = ehEmissaoNormalMercadoria(dp.tpEmis);

  for (const row of r.rows) {
    const dec = decryptFaturamentoRow(row);
    const dpe = dec.dados_parseados || {};
    const emitEx = onlyDigits(dec.prestador_doc || dpe.cnpjPrestador || '');
    const serieEx = String(dpe.serie ?? '1').replace(/\D/g, '') || '1';
    if (emitEx !== emitNovo || serieEx !== serieNova) continue;
    // Mesma chave → notaJaImportada já cuida
    if (String(dec.chave_acesso || '').toUpperCase() === String(parsed.chave_acesso || '').toUpperCase()) {
      continue;
    }

    const exNormal = ehEmissaoNormalMercadoria(dpe.tpEmis);
    if (exNormal && !novoNormal) {
      return {
        tipo: 'duplicada',
        motivo: `Cupom ${numero} já importado na emissão normal (chave ${dec.chave_acesso}). XML de contingência ignorado.`,
        row: dec,
      };
    }
    if (!exNormal && novoNormal) {
      return {
        tipo: 'substituir',
        motivo: `Substituindo contingência do cupom ${numero} pela emissão autorizada.`,
        row: dec,
      };
    }
    // Ambos normal ou ambos contingência, chaves distintas — mesma numeração: não contar 2×
    return {
      tipo: 'duplicada',
      motivo: `Cupom ${numero} (série ${serieNova}) já importado com outra chave (${dec.chave_acesso}).`,
      row: dec,
    };
  }
  return null;
}

/**
 * Formas de chave a procurar no banco.
 * NF-e/NFC-e: 44 dígitos. NFS-e nacional: só dígitos 44–60.
 * NFS-e municipal: `numero|codigoVerificacao` — preservar `|` e letras.
 */
function chavesCandidatasBusca(chaveAcesso) {
  const raw = String(chaveAcesso || '').trim();
  if (!raw) return [];
  const digits = onlyDigits(raw);
  const out = new Set([raw]);
  if (digits.length === 44) out.add(digits);
  if (digits.length > 44 && digits.length <= 60 && /^\d+$/.test(raw.replace(/\s/g, ''))) {
    out.add(digits);
  }
  return [...out];
}

/**
 * Localiza nota pela chave como gravada no banco.
 */
async function buscarNotaPorChave(empresaId, chaveAcesso, db = pool) {
  const candidatos = chavesCandidatasBusca(chaveAcesso);
  if (!candidatos.length) return null;
  const r = await db.query(
    `SELECT * FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND chave_acesso = ANY($2::text[])
     LIMIT 1`,
    [empresaId, candidatos]
  );
  return r.rows[0] || null;
}

/** Mesma NFS-e: representação já gravada zerada e nova representação positiva. */
function ehComplementoNfsePositivo(existente, parsed) {
  if (!existente || !parsed) return false;
  const chave = onlyDigits(parsed.chave_acesso);
  if (chave.length < 40 || chave !== onlyDigits(existente.chave_acesso)) return false;
  const layoutNovo = String(parsed.dados_parseados?.layoutDetectado || '').toLowerCase();
  const layoutExistente = String(existente.dados_parseados?.layoutDetectado || '').toLowerCase();
  if (['nfe', 'nfce', 'sat'].includes(layoutNovo) || ['nfe', 'nfce', 'sat'].includes(layoutExistente)) return false;
  if (existente.situacao === 'cancelada' || parsed.situacao === 'cancelada') return false;
  if (Number(existente.valor_servico) > 0 || Number(parsed.valor_servico) <= 0) return false;
  const numeroExistente = String(existente.numero_nfse || '').replace(/^0+/, '');
  const numeroNovo = String(parsed.numero_nfse || '').replace(/^0+/, '');
  return !numeroExistente || !numeroNovo || numeroExistente === numeroNovo;
}

/**
 * Prova uma devolução de venda emitida pelo cliente contra a empresa.
 * A direção continua `tomada`; o efeito na receita é separado e só nasce
 * quando finNFe=4 referencia uma venda ativa, emitida pela própria empresa.
 */
async function enriquecerDevolucaoVendaRecebida(empresaId, parsed, sentido, origem, db = pool) {
  const dp = { ...(parsed?.dados_parseados || {}) };
  delete dp.devolucaoVendaRecebida;
  const refs = [...new Set((dp.chavesReferenciadas || [])
    .map(onlyDigits)
    .filter((chave) => chave.length === 44))];
  const candidata = sentido === 'tomada'
    && ['nfe', 'nfce'].includes(String(origem || '').toLowerCase())
    && String(dp.finNFe || '').trim() === '4'
    && refs.length > 0;
  if (!candidata) return { ...parsed, dados_parseados: dp };

  const r = await db.query(
    `SELECT id, chave_acesso, numero_nfse, competencia, valor_servico
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND chave_acesso = ANY($2::text[])
        AND COALESCE(sentido, 'emitida') = 'emitida'
        AND situacao IS DISTINCT FROM 'cancelada'
      ORDER BY id
      LIMIT 1`,
    [empresaId, refs],
  );
  if (!r.rowCount) return { ...parsed, dados_parseados: dp };

  const original = r.rows[0];
  dp.devolucaoVendaRecebida = {
    comprovada: true,
    criterio: 'finNFe=4 + refNFe de venda ativa emitida pela empresa',
    chaveVendaOriginal: original.chave_acesso,
    notaVendaOriginal: original.numero_nfse || null,
    competenciaVendaOriginal: original.competencia || null,
    valorVendaOriginal: Number(original.valor_servico) || 0,
  };
  return { ...parsed, dados_parseados: dp };
}

/**
 * Evento de cancelamento NF-e (110111/110112) ou NFS-e (101101/105102/105104)
 * → marca a nota (já importada) como cancelada pela chave.
 * Não cria nota nova; o XML da autorização permanece.
 */
async function aplicarEventoCancelamentoNfe(userId, empresaId, xmlRaw, arquivo = 'evento.xml') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const evento = detectarProcEventoNfe(xmlRaw);
  if (!evento || !isEventoCancelamento(evento)) {
    const err = new Error(mensagemErroProcEventoNfe(evento) || 'XML de evento não suportado.');
    err.status = 400;
    throw err;
  }
  // NF-e 44 dígitos antes de chNFSe — evita Id="ID110111…".
  const chave = evento.chNFe || evento.chNFSe || evento.chave;
  if (!chave) {
    const err = new Error('Evento de cancelamento sem chave de acesso (chNFe/chNFSe).');
    err.status = 400;
    throw err;
  }

  const cStatEv = cStatRetornoEventoNfe(xmlRaw);
  if (cStatEv && !/^(101|135|155)$/.test(cStatEv)) {
    const err = new Error(
      `Evento de cancelamento não homologado (cStat ${cStatEv}). Nota não foi alterada.`
    );
    err.status = 400;
    throw err;
  }

  const row = await buscarNotaPorChave(empresaId, chave);
  if (!row) {
    const err = new Error(
      `Cancelamento: nota da chave ${chave} ainda não está no faturamento. `
      + 'Importe o XML da nota antes ou no mesmo lote.'
    );
    err.status = 404;
    throw err;
  }

  const tipo = nomeEventoNfe(evento);
  const motivo = `Cancelada via evento ${evento.tpEvento} (${tipo}) — arquivo ${arquivo || 'evento.xml'}.`;

  if (row.situacao === 'cancelada') {
    return shapeNota(row);
  }

  const upd = await pool.query(
    `UPDATE empresa_faturamento_notas
        SET situacao = 'cancelada',
            motivo_fiscal = COALESCE(motivo_fiscal, $3),
            atualizado_em = NOW()
      WHERE id = $1 AND empresa_id = $2
      RETURNING *`,
    [row.id, empresaId, motivo]
  );
  return shapeNota(upd.rows[0]);
}

/** Preview do evento de cancelamento (não é nota nova). */
async function previewEventoCancelamentoNfe(userId, empresaId, xmlRaw, arquivo = 'evento.xml') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const evento = detectarProcEventoNfe(xmlRaw);
  if (!evento || !isEventoCancelamento(evento)) {
    return {
      arquivo,
      formato: 'evento_nfe',
      status: 'erro',
      sentido: null,
      familia: null,
      tipoLabel: `Evento: ${nomeEventoNfe(evento)}`,
      chaveAcesso: evento?.chNFe || evento?.chNFSe || null,
      motivo: mensagemErroProcEventoNfe(evento),
      xml: xmlRaw,
    };
  }

  const cStatEv = cStatRetornoEventoNfe(xmlRaw);
  // NF-e 44 dígitos antes de chNFSe — evita Id="ID110111…".
  const chave = evento.chNFe || evento.chNFSe || evento.chave;
  if (cStatEv && !/^(101|135|155)$/.test(cStatEv)) {
    return {
      arquivo,
      formato: 'evento_nfe',
      status: 'erro',
      sentido: null,
      familia: isEventoCancelamentoNfe(evento) ? 'comercio' : 'servico',
      tipoLabel: `Evento: ${nomeEventoNfe(evento)}`,
      chaveAcesso: chave,
      motivo: `Evento com cStat ${cStatEv} — cancelamento não homologado; nada a aplicar.`,
      xml: xmlRaw,
    };
  }

  const row = chave ? await buscarNotaPorChave(empresaId, chave) : null;
  const nota = row ? shapeNota(row) : null;
  const mod = (evento.chNFe && evento.chNFe.length === 44) ? evento.chNFe.slice(20, 22) : '';
  // Preview sem competência derrubava o React no agruparPreview (localeCompare).
  const dhEv = ((String(xmlRaw).match(/<(?:\w+:)?dhEvento[^>]*>([\s\S]*?)<\//i) || [])[1] || '').trim();
  const compEv = (() => {
    const m = dhEv.match(/(\d{4})-(\d{2})/);
    return m ? `${m[1]}${m[2]}` : null;
  })();
  const competencia = nota?.competencia || compEv || null;
  if (nota && nota.situacao === 'cancelada') {
    return {
      arquivo,
      formato: 'evento_nfe',
      status: 'cancelada',
      situacao: 'cancelada',
      sentido: nota.sentido,
      familia: nota.familia,
      competencia,
      tipoLabel: `Evento: ${nomeEventoNfe(evento)}`,
      chaveAcesso: chave,
      cupomPresente: true,
      motivo: 'Esta nota já está cancelada no faturamento.',
      xml: xmlRaw,
      nota,
    };
  }
  return {
    arquivo,
    formato: 'evento_nfe',
    status: 'cancelada',
    situacao: 'cancelada',
    sentido: nota?.sentido || null,
    familia: nota?.familia || (isEventoCancelamentoNfe(evento) ? 'comercio' : 'servico'),
    competencia,
    tipoLabel: `Evento: ${nomeEventoNfe(evento)}${mod ? ` · mod ${mod}` : ''}`,
    chaveAcesso: chave,
    cupomPresente: !!nota,
    motivo: nota
      ? 'Evento de cancelamento — a nota será marcada como cancelada e sai do faturamento.'
      : 'Evento de cancelamento — importe o XML da nota antes (chave ainda não está no faturamento).',
    xml: xmlRaw,
    nota,
  };
}

/**
 * Import antigo tratava CFeCanc como venda (chave = Id do ADC).
 * Ao aplicar o cancelamento, remove essa nota fantasma do faturamento.
 */
async function anularFantasmaAdcSeHouver(empresaId, chaveCancDoc, arquivo) {
  const chaveDoc = onlyDigits(chaveCancDoc);
  if (!chaveDoc || chaveDoc.length !== 44) return;
  const motivoFantasma =
    `Anulada: XML era CFeCanc/ADC (não venda) — arquivo ${arquivo || 'adc.xml'}.`;
  await pool.query(
    `UPDATE empresa_faturamento_notas
        SET situacao = 'cancelada',
            apenas_contabil = true,
            motivo_fiscal = COALESCE(motivo_fiscal, $3),
            atualizado_em = NOW()
      WHERE empresa_id = $1
        AND chave_acesso = $2
        AND (
          situacao IS DISTINCT FROM 'cancelada'
          OR COALESCE(apenas_contabil, false) = false
          OR motivo_fiscal IS NULL
        )`,
    [empresaId, chaveDoc, motivoFantasma],
  );
}

/**
 * Aplica UM cancelamento SAT (objeto de `detectarCfeCancMany`).
 */
async function aplicarCancelamentoCfeSatUm(userId, empresaId, canc, arquivo = 'adc.xml') {
  if (!canc) {
    const err = new Error('XML não é cancelamento de CF-e SAT (CFeCanc).');
    err.status = 400;
    throw err;
  }
  if (!canc.chCanc) {
    const err = new Error('Cancelamento SAT sem chCanc (chave do cupom original).');
    err.status = 400;
    throw err;
  }

  const row = await buscarNotaPorChave(empresaId, canc.chCanc);

  let fantasmaAnulado = null;
  if (canc.chaveCancDoc && canc.chaveCancDoc !== canc.chCanc) {
    const fantAntes = await buscarNotaPorChave(empresaId, canc.chaveCancDoc);
    if (fantAntes && fantAntes.situacao !== 'cancelada') {
      await anularFantasmaAdcSeHouver(empresaId, canc.chaveCancDoc, arquivo);
      fantasmaAnulado = await buscarNotaPorChave(empresaId, canc.chaveCancDoc);
    }
  }

  if (!row) {
    if (fantasmaAnulado) {
      return shapeNota(fantasmaAnulado);
    }
    const err = new Error(
      `Cancelamento SAT: cupom da chave ${canc.chCanc} ainda não está no faturamento. `
      + 'Importe o XML do cupom (AD…/CFe…) antes ou no mesmo lote.',
    );
    err.status = 404;
    throw err;
  }

  const motivo = `Cancelada via CFeCanc (SAT) — arquivo ${arquivo || 'adc.xml'}.`;

  if (row.situacao === 'cancelada') {
    return shapeNota(row);
  }

  const upd = await pool.query(
    `UPDATE empresa_faturamento_notas
        SET situacao = 'cancelada',
            motivo_fiscal = COALESCE(motivo_fiscal, $3),
            atualizado_em = NOW()
      WHERE id = $1 AND empresa_id = $2
      RETURNING *`,
    [row.id, empresaId, motivo],
  );
  return shapeNota(upd.rows[0]);
}

/**
 * CFeCanc / ADC… / LoteCFeCanc → aplica TODOS os cancelamentos do arquivo.
 */
async function aplicarCancelamentoCfeSat(userId, empresaId, xmlRaw, arquivo = 'adc.xml') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const many = detectarCfeCancMany(xmlRaw);
  if (!many.length) {
    const err = new Error('XML não é cancelamento de CF-e SAT (CFeCanc).');
    err.status = 400;
    throw err;
  }

  const notas = [];
  let lastErr = null;
  for (const canc of many) {
    try {
      const nota = await aplicarCancelamentoCfeSatUm(userId, empresaId, canc, arquivo);
      if (nota) notas.push(nota);
    } catch (err) {
      lastErr = err;
      if (many.length > 1 && (err.status === 404 || err.status === 400)) continue;
      throw err;
    }
  }
  if (!notas.length && lastErr) throw lastErr;
  return notas.length === 1 ? notas[0] : notas;
}

/** Preview de UM cancelamento SAT. */
async function previewCancelamentoCfeSatUm(userId, empresaId, canc, arquivo = 'adc.xml', xmlRaw = '') {
  const xmlBloco = (canc && canc.xml) || xmlRaw;
  if (!canc || !canc.chCanc) {
    return {
      arquivo,
      formato: 'evento_sat',
      status: 'erro',
      sentido: null,
      familia: 'comercio',
      tipoLabel: 'SAT: cancelamento',
      chaveAcesso: canc && canc.chCanc ? canc.chCanc : null,
      valorServico: canc && canc.valorCFe != null ? canc.valorCFe : null,
      valorReceita: canc && canc.valorCFe != null ? canc.valorCFe : null,
      motivo: 'Cancelamento SAT (CFeCanc) sem chCanc — não é possível aplicar.',
      xml: xmlBloco,
    };
  }

  const row = await buscarNotaPorChave(empresaId, canc.chCanc);
  const nota = row ? shapeNota(row) : null;
  const valorXml = canc.valorCFe != null ? Number(canc.valorCFe) : null;
  const valorPreview = nota && nota.valorServico != null
    ? Number(nota.valorServico)
    : (valorXml != null && !Number.isNaN(valorXml) ? valorXml : null);
  const valorReceitaPreview = nota && nota.valorReceita != null
    ? Number(nota.valorReceita)
    : valorPreview;

  let fantasmaAtivo = false;
  if (canc.chaveCancDoc && canc.chaveCancDoc !== canc.chCanc) {
    const fant = await buscarNotaPorChave(empresaId, canc.chaveCancDoc);
    fantasmaAtivo = !!(fant && fant.situacao !== 'cancelada');
  }

  if (!nota && !fantasmaAtivo) {
    let fantasmaJaCancelado = null;
    if (canc.chaveCancDoc && canc.chaveCancDoc !== canc.chCanc) {
      fantasmaJaCancelado = await buscarNotaPorChave(empresaId, canc.chaveCancDoc);
    }
    if (fantasmaJaCancelado && fantasmaJaCancelado.situacao === 'cancelada') {
      const fantShape = shapeNota(fantasmaJaCancelado);
      return {
        arquivo,
        formato: 'evento_sat',
        status: 'duplicada',
        situacao: 'cancelada',
        sentido: 'emitida',
        familia: 'comercio',
        tipoLabel: 'SAT: cancelamento (fantasma já anulado)',
        competencia: fantShape.competencia || canc.competencia || null,
        numeroNfse: fantShape.numeroNfse || canc.numeroCFe || null,
        dataEmissao: fantShape.dataEmissao || canc.dataEmissao || null,
        chaveAcesso: canc.chCanc,
        cupomPresente: false,
        valorServico: valorPreview != null ? valorPreview : (fantShape.valorServico != null ? fantShape.valorServico : null),
        valorReceita: valorReceitaPreview != null ? valorReceitaPreview : (fantShape.valorReceita != null ? fantShape.valorReceita : fantShape.valorServico),
        motivo:
          'Fantasma do ADC já estava anulado. Cupom original não está no faturamento — nada novo a gravar.',
        xml: xmlBloco,
      };
    }
    return {
      arquivo,
      formato: 'evento_sat',
      status: 'cancelada',
      situacao: 'cancelada',
      sentido: 'emitida',
      familia: 'comercio',
      tipoLabel: 'SAT: cancelamento (cupom ausente)',
      competencia: canc.competencia || null,
      numeroNfse: canc.numeroCFe || null,
      dataEmissao: canc.dataEmissao || null,
      chaveAcesso: canc.chCanc,
      cupomPresente: false,
      valorServico: valorPreview,
      valorReceita: valorReceitaPreview,
      motivo:
        'Cupom ainda não está no faturamento. Inclua o XML do cupom (AD…/CFe…) no mesmo lote '
        + 'ou importe o cupom antes — sem isso este cancelamento não grava.',
      xml: xmlBloco,
    };
  }

  if (nota && nota.situacao === 'cancelada' && !fantasmaAtivo) {
    return {
      arquivo,
      formato: 'evento_sat',
      status: 'duplicada',
      situacao: 'cancelada',
      sentido: nota.sentido || 'emitida',
      familia: 'comercio',
      tipoLabel: 'SAT: cancelamento (já aplicado)',
      competencia: nota.competencia || canc.competencia || null,
      numeroNfse: nota.numeroNfse || canc.numeroCFe || null,
      dataEmissao: nota.dataEmissao || canc.dataEmissao || null,
      valorServico: valorPreview,
      valorReceita: valorReceitaPreview,
      chaveAcesso: canc.chCanc,
      cupomPresente: true,
      motivo: 'Este cupom SAT já está cancelado no faturamento.',
      xml: xmlBloco,
    };
  }

  return {
    arquivo,
    formato: 'evento_sat',
    status: 'cancelada',
    situacao: 'cancelada',
    sentido: (nota && nota.sentido) || 'emitida',
    familia: 'comercio',
    tipoLabel: nota
      ? `SAT: cancelamento → cupom ${nota.numeroNfse || canc.numeroCFe || ''}`
      : 'SAT: cancelamento (anula fantasma ADC)',
    competencia: (nota && nota.competencia) || canc.competencia || null,
    numeroNfse: (nota && nota.numeroNfse) || canc.numeroCFe || null,
    dataEmissao: (nota && nota.dataEmissao) || canc.dataEmissao || null,
    valorServico: valorPreview,
    valorReceita: valorReceitaPreview,
    chaveAcesso: canc.chCanc,
    cupomPresente: !!(nota || fantasmaAtivo),
    motivo: fantasmaAtivo && nota && nota.situacao === 'cancelada'
      ? 'Cupom já cancelado; ainda há nota fantasma do ADC (import antigo) — será anulada.'
      : (nota
        ? 'Cancelamento SAT (CFeCanc/ADC) — o cupom será marcado como cancelado e sai do faturamento.'
        : 'Cancelamento SAT — anula nota fantasma do ADC; cupom original ainda não está no banco.'),
    xml: xmlBloco,
  };
}

/** Preview — 1 arquivo pode ter N CFeCanc (LoteCFeCanc). */
async function previewCancelamentoCfeSat(userId, empresaId, xmlRaw, arquivo = 'adc.xml') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const many = detectarCfeCancMany(xmlRaw);
  if (!many.length) {
    return previewCancelamentoCfeSatUm(userId, empresaId, null, arquivo, xmlRaw);
  }
  const itens = [];
  for (const canc of many) {
    itens.push(await previewCancelamentoCfeSatUm(userId, empresaId, canc, arquivo, xmlRaw));
  }
  if (itens.length === 1) return itens[0];
  return itens;
}

/** Chaves já gravadas — import pasta cruza e pula duplicata sem re-parse. */
async function listarChavesImportadas(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const r = await pool.query(
    `SELECT UPPER(TRIM(chave_acesso)) AS chave
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND chave_acesso IS NOT NULL
        AND TRIM(chave_acesso) <> ''`,
    [empresaId]
  );
  const chaves = [];
  const seen = new Set();
  for (const row of r.rows) {
    const c = row.chave;
    if (!c || seen.has(c)) continue;
    seen.add(c);
    chaves.push(c);
  }
  return { empresaId: Number(empresaId), total: chaves.length, chaves };
}

function shapePreviewItem(arquivo, parsed, extra = {}) {
  const cancelada = parsed.situacao === 'cancelada';
  const sentido = normalizarSentido(extra.sentido || 'emitida');
  const formato = extra.formato || 'xml';
  const origemFat = formato === 'nfce' || formato === 'nfe' || formato === 'sat'
    ? formato
    : (parsed._origemFaturamento || null);
  const receita = avaliarReceitaFiscal(parsed, { origem: origemFat, sentido });
  const abateDev = receita.abateFaturamento || receita.valorReceita < -0.009;
  const foraFat = !cancelada
    && sentido === 'emitida'
    && !abateDev
    && (receita.somenteNaoReceita || extra.apenasContabil === true);
  let status = extra.status || (cancelada ? 'cancelada' : 'ok');
  if (abateDev && (status === 'ok' || status === 'fora_faturamento')) {
    status = 'ok';
  }
  if (foraFat && (!extra.status || extra.status === 'ok')) {
    status = 'fora_faturamento';
  }
  let motivo = extra.motivo;
  if (abateDev) {
    motivo = receita.motivo || extra.motivo
      || 'Devolução de venda — abate a receita bruta no mês (Res. CGSN 140/2018 art. 17).';
  }
  if (!motivo && foraFat) {
    motivo = receita.motivo
      || 'Operação sem receita bruta (CFOP não-receita) — será salva fora do faturamento.';
  }
  if (!motivo && receita.parcialNaoReceita && sentido === 'emitida' && !cancelada) {
    motivo = `Parte da nota não é receita (R$ ${receita.valorNaoReceita.toFixed(2)}). `
      + `Entra no faturamento: R$ ${receita.valorReceita.toFixed(2)}. ${receita.motivo || ''}`;
  }
  if (!motivo && cancelada) {
    motivo = sentido === 'tomada'
      ? 'Nota cancelada — será salva mas não conta como despesa ativa.'
      : 'Nota cancelada — será salva mas não entra no faturamento.';
  }
  return {
    arquivo,
    formato,
    status,
    situacao: parsed.situacao || 'ativa',
    sentido,
    familia: extra.familia || (formato === 'nfe' || formato === 'nfce' || formato === 'sat' ? 'comercio' : 'servico'),
    tipoLabel: abateDev
      ? (extra.tipoLabel
        ? `${String(extra.tipoLabel).replace(/\s*·\s*fora do fat.*/i, '')} · devolução (abate)`
        : 'Devolução de venda · abate receita')
      : foraFat
        ? (extra.tipoLabel ? `${extra.tipoLabel} · fora do fat` : 'Comércio · fora do faturamento')
        : extra.tipoLabel || null,
    competencia: parsed.competencia,
    numeroNfse: parsed.numero_nfse,
    dataEmissao: parsed.data_emissao,
    valorServico: parsed.valor_servico,
    valorReceita: receita.valorReceita,
    valorNaoReceita: receita.valorNaoReceita,
    cfopsNaoReceita: receita.cfopsNaoReceita,
    apenasContabil: foraFat,
    valorIss: parsed.valor_iss,
    tomadorNome: parsed.tomador_nome,
    prestadorNome: parsed.prestador_nome || parsed.dados_parseados?.razaoPrestador || null,
    contraparteNome: extra.contraparteNome || null,
    contraparteDoc: extra.contraparteDoc || null,
    descricaoServico: parsed.descricao_servico,
    chaveAcesso: parsed.chave_acesso,
    layout: parsed.dados_parseados?.layoutDetectado || null,
    motivo: motivo || undefined,
    dataInferidaPasta: !!(extra.dataInferidaPasta || parsed._dataInferidaPasta),
    podeImportarComDataPasta: !!extra.podeImportarComDataPasta,
    grupoErro: extra.grupoErro,
    xml: extra.xml,
    conteudo: extra.conteudo,
    tipoForaFat: foraFat
      ? tipoForaFaturamento({
        dadosParseados: parsed.dados_parseados,
        motivoFiscal: motivo,
        valorServico: parsed.valor_servico,
        itens: (parsed.dados_parseados?.itens || []).map((i) => ({
          cfop: String(i.cfop || '').replace(/\D/g, ''),
          valor: Number(i.valor) || 0,
        })),
      })
      : null,
  };
}

/** Contrato mínimo antes de chamar um parse de "compatível" ou "duplicado". */
function erroIntegridadeDocumento(parsed, formato = 'xml') {
  const layout = parsed?.dados_parseados?.layoutDetectado || null;
  if (formato === 'xml' && layout === 'generico') {
    return {
      motivo: 'O XML parece fiscal, mas nenhum layout NFS-e compatível foi identificado com segurança.',
      grupoErro: 'formato_nao_compativel',
    };
  }
  if (!parsed?.numero_nfse && !parsed?.chave_acesso) {
    return { motivo: 'Documento reconhecido sem número ou chave fiscal.', grupoErro: 'conteudo_incompleto' };
  }
  if (!parsed?.competencia && !parsed?.data_emissao) {
    return { motivo: 'Documento reconhecido sem data/competência utilizável.', grupoErro: 'conteudo_incompleto' };
  }
  if (!Number.isFinite(Number(parsed?.valor_servico))) {
    return { motivo: 'Documento reconhecido sem valor fiscal utilizável.', grupoErro: 'conteudo_incompleto' };
  }
  const prest = onlyDigits(parsed?.prestador_doc || parsed?.dados_parseados?.cnpjPrestador || '');
  const toma = onlyDigits(parsed?.tomador_doc || '');
  if (!prest && !toma) {
    return {
      motivo: 'Documento reconhecido sem CNPJ/CPF do prestador ou tomador; importação bloqueada para não classificar silenciosamente.',
      grupoErro: 'conteudo_incompleto',
    };
  }
  return null;
}

async function previewNotaParsed(userId, empresaId, arquivo, parsed, { formato, conteudo, xml, statusForce, motivoForce, podeImportarComDataPasta } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  parsed = garantirChaveNfseSemChave(parsed, formato);

  const cnpjEmpresa = onlyDigits(empresa.cnpj);
  const integridade = erroIntegridadeDocumento(parsed, formato);
  if (integridade) {
    return shapePreviewItem(arquivo, parsed, {
      formato,
      conteudo,
      xml,
      sentido: null,
      familia: formato === 'xml' ? 'servico' : 'comercio',
      tipoLabel: integridade.grupoErro === 'formato_nao_compativel'
        ? 'Formato de XML ainda não compatível'
        : 'Documento fiscal com conteúdo incompleto',
      status: 'erro',
      motivo: integridade.motivo,
      grupoErro: integridade.grupoErro,
      dataInferidaPasta: parsed?._dataInferidaPasta,
    });
  }
  const classif = classificarNotaFiscal(parsed, cnpjEmpresa, formato);

  // Integridade/classificação vem antes de duplicidade. Uma chave já gravada não
  // pode mascarar parser parcial nem CNPJ estruturalmente perdido.
  if (classif.status === 'erro') {
    return shapePreviewItem(arquivo, parsed, {
      formato,
      conteudo,
      xml,
      sentido: classif.sentido,
      familia: classif.familia,
      tipoLabel: classif.label,
      contraparteNome: classif.contraparteNome,
      contraparteDoc: classif.contraparteDoc,
      status: 'erro',
      motivo: classif.motivo,
      dataInferidaPasta: parsed._dataInferidaPasta,
    });
  }

  parsed = await enriquecerDevolucaoVendaRecebida(
    empresaId,
    parsed,
    normalizarSentido(classif.sentido || 'emitida'),
    formato,
  );

  const existenteMesmaChave = await buscarNotaPorChave(empresaId, parsed.chave_acesso);
  if (existenteMesmaChave) {
    const decEx = decryptFaturamentoRow(existenteMesmaChave);
    const dpe = decEx.dados_parseados || {};
    const complementoNfse = ehComplementoNfsePositivo(decEx, parsed);
    const novoNormal = ehEmissaoNormalMercadoria(parsed.dados_parseados?.tpEmis);
    const exNormal = ehEmissaoNormalMercadoria(dpe.tpEmis);
    // Complemento NFS-e segue para confirmação; não é duplicata.
    // Contingência gravada com a chave do protocolo → autorização substitui.
    if (!complementoNfse && !(!exNormal && novoNormal)) {
      return shapePreviewItem(arquivo, parsed, {
        formato,
        conteudo,
        xml,
        sentido: classif.sentido || 'emitida',
        familia: classif.familia,
        tipoLabel: classif.label,
        contraparteNome: classif.contraparteNome,
        contraparteDoc: classif.contraparteDoc,
        status: 'duplicada',
        motivo: 'Nota já importada anteriormente.',
        dataInferidaPasta: parsed._dataInferidaPasta,
      });
    }
  }

  const conflito = await resolverConflitoMercadoria(empresaId, parsed);
  if (conflito?.tipo === 'duplicada') {
    return shapePreviewItem(arquivo, parsed, {
      formato,
      conteudo,
      xml,
      sentido: classif.sentido || 'emitida',
      familia: classif.familia,
      tipoLabel: classif.label,
      contraparteNome: classif.contraparteNome,
      contraparteDoc: classif.contraparteDoc,
      status: 'duplicada',
      motivo: conflito.motivo,
      dataInferidaPasta: parsed._dataInferidaPasta,
    });
  }
  if (conflito?.tipo === 'substituir') {
    return shapePreviewItem(arquivo, parsed, {
      formato,
      conteudo,
      xml,
      sentido: classif.sentido || 'emitida',
      familia: classif.familia,
      tipoLabel: classif.label,
      contraparteNome: classif.contraparteNome,
      contraparteDoc: classif.contraparteDoc,
      status: statusForce || classif.status || undefined,
      apenasContabil: !!classif.entradaEmitente || classif.status === 'fora_faturamento',
      motivo: conflito.motivo,
      dataInferidaPasta: parsed._dataInferidaPasta,
      podeImportarComDataPasta: !!podeImportarComDataPasta,
    });
  }

  const compFmt = parsed.competencia
    ? `${String(parsed.competencia).slice(0, 4)}/${String(parsed.competencia).slice(4, 6)}`
    : null;
  return shapePreviewItem(arquivo, parsed, {
    formato,
    conteudo,
    xml,
    sentido: classif.sentido || 'emitida',
    familia: classif.familia,
    tipoLabel: classif.label,
    contraparteNome: classif.contraparteNome,
    contraparteDoc: classif.contraparteDoc,
    status: statusForce || classif.status || undefined,
    apenasContabil: !!classif.entradaEmitente || classif.status === 'fora_faturamento',
    motivo: motivoForce
      || classif.motivo
      || (parsed._dataInferidaPasta && statusForce
        ? `XML sem data — competência ${compFmt} pela pasta. Clique em “Importar com data da pasta” para incluir.`
        : undefined),
    dataInferidaPasta: parsed._dataInferidaPasta,
    podeImportarComDataPasta: !!podeImportarComDataPasta,
  });
}

async function previewErroComTipo(userId, empresaId, xmlRaw, arquivo, errMsg, formatoFallback = 'xml') {
  const empresa = await assertEmpresa(userId, empresaId);
  const cnpjEmpresa = onlyDigits(empresa?.cnpj);
  const inferido = inferirTipoXmlBruto(xmlRaw, cnpjEmpresa);
  // Sem fallback "Serviço/Comércio": se não reconheceu, o label/motivo reais do inferidor.
  const motivo = inferido.familia == null && inferido.motivo
    ? inferido.motivo
    : (errMsg || inferido.motivo || 'Erro ao ler XML.');
  return {
    arquivo,
    formato: inferido.formato || formatoFallback,
    status: 'erro',
    sentido: inferido.sentido,
    familia: inferido.familia,
    tipoLabel: inferido.label || 'XML não reconhecido',
    contraparteNome: inferido.contraparteNome,
    contraparteDoc: inferido.contraparteDoc,
    chaveAcesso: inferido.chaveAcesso || undefined,
    grupoErro: inferido.grupoErro,
    motivo,
    xml: xmlRaw,
  };
}

async function previewNfeMercadoria(userId, empresaId, xmlRaw, arquivo = 'arquivo.xml') {
  try {
    // enviNFe / vários nfeProc no mesmo arquivo: 1 XML → N notas
    const lista = parseNfeMercadoriaXmlMany(xmlRaw);
    const itens = [];
    for (const { parsed, xml } of lista) {
      const formato = parsed._origemFaturamento === 'nfce' ? 'nfce' : 'nfe';
      itens.push(await previewNotaParsed(userId, empresaId, arquivo, parsed, {
        formato,
        xml,
      }));
    }
    if (itens.length === 1) return itens[0];
    return itens;
  } catch (err) {
    return previewErroComTipo(
      userId,
      empresaId,
      xmlRaw,
      arquivo,
      err.message || 'Erro ao ler NF-e/NFC-e.',
      'nfe',
    );
  }
}

async function previewCfeSat(userId, empresaId, xmlRaw, arquivo = 'arquivo.xml') {
  try {
    // Lote SAT (envCFe/LoteCFe): 1 arquivo → N cupons
    const lista = parseCfeSatXmlMany(xmlRaw);
    const itens = [];
    for (const { parsed, xml } of lista) {
      itens.push(await previewNotaParsed(userId, empresaId, arquivo, parsed, {
        formato: 'sat',
        xml,
      }));
    }
    if (itens.length === 1) return itens[0];
    return itens;
  } catch (err) {
    return previewErroComTipo(
      userId,
      empresaId,
      xmlRaw,
      arquivo,
      err.message || 'Erro ao ler CF-e SAT.',
      'sat',
    );
  }
}

async function previewXml(userId, empresaId, xmlRaw, arquivo = 'arquivo.xml', opts = {}) {
  xmlRaw = expandirAdSatSeBase64(xmlRaw);
  const evento = detectarProcEventoNfe(xmlRaw);
  if (evento) {
    if (isEventoCancelamento(evento)) {
      return previewEventoCancelamentoNfe(userId, empresaId, xmlRaw, arquivo);
    }
    const tipo = nomeEventoNfe(evento);
    return {
      arquivo,
      formato: 'evento_nfe',
      status: 'erro',
      sentido: null,
      familia: null,
      tipoLabel: `Evento: ${tipo}`,
      chaveAcesso: evento.chNFe || null,
      motivo: mensagemErroProcEventoNfe(evento),
      xml: xmlRaw,
    };
  }
  if (isCfeCancXml(xmlRaw)) {
    const cancs = await previewCancelamentoCfeSat(userId, empresaId, xmlRaw, arquivo);
    // Arquivo misto (vendas + cancelamentos no mesmo XML): as vendas contam.
    if (isCfeSatXml(xmlRaw)) {
      const vendas = await previewCfeSat(userId, empresaId, semBlocosCanc(xmlRaw), arquivo);
      return [
        ...(Array.isArray(vendas) ? vendas : [vendas]),
        ...(Array.isArray(cancs) ? cancs : [cancs]),
      ].filter(Boolean);
    }
    return cancs;
  }
  const modeloExtra = detectarModeloFiscalExtra(xmlRaw);
  if (modeloExtra) {
    return {
      arquivo,
      formato: modeloExtra.codigo,
      status: 'erro',
      sentido: null,
      familia: null,
      tipoLabel: modeloExtra.label,
      chaveAcesso: null,
      motivo: mensagemModeloExtra(modeloExtra),
      modeloExtra: {
        codigo: modeloExtra.codigo,
        modelo: modeloExtra.modelo,
        entraReceitaHoje: modeloExtra.entraReceitaHoje,
        podeEntrarReceitaFuturo: modeloExtra.podeEntrarReceitaFuturo,
        grupoErro: modeloExtra.grupoErro,
      },
      xml: xmlRaw,
    };
  }
  try {
    if (isCfeSatXml(xmlRaw)) {
      return previewCfeSat(userId, empresaId, xmlRaw, arquivo);
    }
    if (isNfeMercadoriaXml(xmlRaw)) {
      return previewNfeMercadoria(userId, empresaId, xmlRaw, arquivo);
    }
    // Lote NFS-e: 1 arquivo → N notas (cada bloco com seu XML)
    const compHint = String(opts.competenciaPasta || '').replace(/\D/g, '').slice(0, 6) || null;
    const lista = parseNfseXmlMany(xmlRaw, {
      arquivo,
      competenciaPasta: compHint || undefined,
    });
    const itens = [];
    for (const { parsed, xml } of lista) {
      if (parsed?._erroParse) {
        itens.push({
          arquivo,
          formato: 'xml',
          status: 'erro',
          sentido: null,
          familia: 'servico',
          tipoLabel: 'NFS-e com conteúdo incompleto',
          numeroNfse: parsed.numero_nfse || null,
          layout: parsed.dados_parseados?.layoutDetectado || null,
          motivo: parsed._erroParse,
          grupoErro: 'conteudo_incompleto',
        });
        continue;
      }
      const extra = {};
      if (parsed._dataInferidaPasta) {
        const compFmt = `${String(parsed.competencia).slice(0, 4)}/${String(parsed.competencia).slice(4, 6)}`;
        extra.statusForce = 'erro';
        extra.podeImportarComDataPasta = true;
        extra.motivoForce =
          `XML sem data de emissão — competência ${compFmt} pela pasta. `
          + 'Use “Importar com data da pasta” no card (não duplica se já estiver no banco).';
      }
      itens.push(await previewNotaParsed(userId, empresaId, arquivo, parsed, {
        formato: 'xml',
        xml,
        ...extra,
      }));
    }
    if (itens.length === 1) return itens[0];
    return itens;
  } catch (err) {
    // Sem data + pasta YYYY/MM (ou mês + anoHint no body): tenta de novo
    const msg = err.message || '';
    const compPasta = String(opts.competenciaPasta || '').replace(/\D/g, '').slice(0, 6)
      || competenciaFromArquivoPath(arquivo, {
        anoHint: opts.anoHint,
        mesHint: opts.mesHint,
      });
    if (compPasta && compPasta.length === 6
      && /sem data de emissão|XML sem data|competência \(data\)/i.test(msg)) {
      try {
        const lista2 = parseNfseXmlMany(xmlRaw, { arquivo, competenciaPasta: compPasta });
        const itens2 = [];
        for (const { parsed, xml } of lista2) {
          const compFmt = `${compPasta.slice(0, 4)}/${compPasta.slice(4, 6)}`;
          itens2.push(await previewNotaParsed(userId, empresaId, arquivo, parsed, {
            formato: 'xml',
            xml,
            statusForce: 'erro',
            podeImportarComDataPasta: true,
            motivoForce:
              `XML sem data de emissão — competência ${compFmt} pela pasta. `
              + 'Use “Importar com data da pasta” no card (não duplica se já estiver no banco).',
          }));
        }
        if (itens2.length === 1) return itens2[0];
        if (itens2.length) return itens2;
      } catch {
        /* cai no erro original */
      }
    }
    return previewErroComTipo(
      userId,
      empresaId,
      xmlRaw,
      arquivo,
      err.message || 'Erro ao ler XML.',
      'xml',
    );
  }
}

function validarPeriodoHeaderCompetencia(header) {
  if (!header?.dataInicio || !header?.dataFim) {
    return { ok: false, motivo: 'Período do arquivo (datas início/fim) inválido.' };
  }
  const comp = faturamentoImportacao.competenciaFromHeader(header);
  if (!comp) {
    return { ok: false, motivo: 'Não foi possível identificar a competência pelo cabeçalho do arquivo.' };
  }
  const ini = String(header.dataInicio).slice(0, 7);
  const fim = String(header.dataFim).slice(0, 7);
  const compYm = `${comp.slice(0, 4)}-${comp.slice(4, 6)}`;
  if (ini !== compYm || fim !== compYm) {
    return {
      ok: false,
      motivo: `Período do arquivo (${ini} a ${fim}) não corresponde a um único mês (${compYm}).`,
    };
  }
  return { ok: true, competencia: comp };
}

async function previewSpTxt(userId, empresaId, txtRaw, arquivo = 'arquivo.txt') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  try {
    const { header, notas, trailer, linhasErro } = parseNfseSpTxtExport(txtRaw);
    const periodo = validarPeriodoHeaderCompetencia(header);
    if (!periodo.ok) {
      return {
        arquivo,
        formato: 'sp_txt',
        status: 'erro',
        motivo: periodo.motivo,
        itens: [],
      };
    }

    const importacaoZerada = notas.length === 0
      && linhasErro.length === 0
      && trailer
      && (trailer.quantidade || 0) === 0
      && (trailer.valorServicos || 0) === 0;

    const itens = [];
    for (const nota of notas) {
      const linhaArquivo = `${arquivo}#${nota.numero_nfse || nota._numeroLinha}`;
      const { _linhaBruta, _numeroLinha, ...parsed } = nota;
      const item = await previewNotaParsed(userId, empresaId, linhaArquivo, parsed, {
        formato: 'sp_txt',
        conteudo: _linhaBruta,
      });
      item.versaoLayout = header.versaoLayout;
      itens.push(item);
    }
    for (const falha of linhasErro) {
      itens.push({
        arquivo: `${arquivo}#L${falha.linha}`,
        formato: 'sp_txt',
        status: 'erro',
        motivo: falha.erro,
        numeroNfse: falha.numero,
      });
    }
    for (const motivo of conferirTrailerSpTxt(notas, trailer)) {
      itens.push({ arquivo: `${arquivo}#trailer`, formato: 'sp_txt', status: 'erro', motivo });
    }

    return {
      arquivo,
      formato: 'sp_txt',
      header,
      trailer,
      competencia: periodo.competencia,
      importacaoZerada,
      itens,
      resumo: {
        totalLinhas: notas.length + linhasErro.length,
        ativas: itens.filter((i) => i.status === 'ok').length,
        canceladas: itens.filter((i) => i.status === 'cancelada').length,
        duplicadas: itens.filter((i) => i.status === 'duplicada').length,
        erros: itens.filter((i) => i.status === 'erro').length,
        trailerQuantidade: trailer?.quantidade ?? null,
        trailerValor: trailer?.valorServicos ?? null,
        competencia: periodo.competencia,
        zerado: importacaoZerada,
      },
    };
  } catch (err) {
    return {
      arquivo,
      formato: 'sp_txt',
      status: 'erro',
      motivo: err.message || 'Erro ao ler TXT SP.',
      itens: [],
    };
  }
}

async function previewOsascoCsv(userId, empresaId, csvRaw, arquivo = 'arquivo.csv') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  try {
    const { header, notas, trailer, linhasErro, sentidoArquivo } = parseNfseOsascoCsvExport(csvRaw);
    const periodo = validarPeriodoHeaderCompetencia({
      dataInicio: header.dataInicio,
      dataFim: header.dataFim,
    });
    if (!periodo.ok) {
      return {
        arquivo,
        formato: 'osasco_csv',
        status: 'erro',
        motivo: periodo.motivo,
        itens: [],
      };
    }

    const importacaoZerada = notas.length === 0
      && linhasErro.length === 0
      && trailer
      && (trailer.quantidade || 0) === 0
      && (trailer.valorTotal || 0) === 0;

    const itens = [];
    for (const nota of notas) {
      const linhaArquivo = `${arquivo}#${nota.numero_nfse || nota._numeroLinha}`;
      const { _linhaBruta, _numeroLinha, ...parsed } = nota;
      if (!parsed._sentido) parsed._sentido = sentidoArquivo;
      const item = await previewNotaParsed(userId, empresaId, linhaArquivo, parsed, {
        formato: 'osasco_csv',
        conteudo: _linhaBruta,
        sentido: parsed._sentido,
      });
      itens.push(item);
    }
    for (const falha of linhasErro) {
      itens.push({
        arquivo: `${arquivo}#L${falha.linha}`,
        formato: 'osasco_csv',
        status: 'erro',
        motivo: falha.erro,
        numeroNfse: falha.numero,
      });
    }
    if (trailer && notas.length > 0) {
      const ativas = itens.filter((i) => i.status === 'ok' || i.status === 'cancelada');
      const qtd = ativas.length;
      const totalAtivas = ativas
        .filter((i) => i.status === 'ok')
        .reduce((s, i) => s + (Number(i.valorServico) || 0), 0);
      if (trailer.quantidade != null && trailer.quantidade !== qtd) {
        itens.push({
          arquivo: `${arquivo}#trailer`,
          formato: 'osasco_csv',
          status: 'erro',
          motivo: `Trailer do CSV indica ${trailer.quantidade} nota(s), mas foram lidas ${qtd}.`,
        });
      }
      if (trailer.valorTotal != null && Math.abs(trailer.valorTotal - totalAtivas) > 0.02) {
        itens.push({
          arquivo: `${arquivo}#trailer-valor`,
          formato: 'osasco_csv',
          status: 'erro',
          motivo: `Trailer R$ ${trailer.valorTotal.toFixed(2)} ≠ soma das notas ativas R$ ${totalAtivas.toFixed(2)}.`,
        });
      }
    }

    return {
      arquivo,
      formato: 'osasco_csv',
      header,
      trailer,
      competencia: periodo.competencia,
      importacaoZerada,
      itens,
      resumo: {
        totalLinhas: notas.length + linhasErro.length,
        ativas: itens.filter((i) => i.status === 'ok').length,
        canceladas: itens.filter((i) => i.status === 'cancelada').length,
        duplicadas: itens.filter((i) => i.status === 'duplicada').length,
        erros: itens.filter((i) => i.status === 'erro').length,
        trailerQuantidade: trailer?.quantidade ?? null,
        trailerValor: trailer?.valorTotal ?? null,
        competencia: periodo.competencia,
        zerado: importacaoZerada,
        sentido: sentidoArquivo,
      },
    };
  } catch (err) {
    return {
      arquivo,
      formato: 'osasco_csv',
      status: 'erro',
      motivo: err.message || 'Erro ao ler CSV Osasco.',
      itens: [],
    };
  }
}

async function previewSpCsv(userId, empresaId, csvRaw, arquivo = 'arquivo.csv') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  try {
    const { header, notas, trailer, linhasErro, sentidoArquivo } = parseNfseSpCsvExport(csvRaw, { nomeArquivo: arquivo });
    const competencias = [...new Set(notas.map((nota) => nota.competencia).filter(Boolean))];
    const itens = [];
    for (const nota of notas) {
      const linhaArquivo = `${arquivo}#${nota.numero_nfse || nota._numeroLinha}`;
      const { _linhaBruta, _numeroLinha, ...parsed } = nota;
      const item = await previewNotaParsed(userId, empresaId, linhaArquivo, parsed, {
        formato: 'sp_csv', conteudo: _linhaBruta, sentido: parsed._sentido || sentidoArquivo,
      });
      itens.push(item);
    }
    for (const falha of linhasErro) {
      itens.push({
        arquivo: `${arquivo}#L${falha.linha}`, formato: 'sp_csv', status: 'erro',
        motivo: falha.erro, numeroNfse: falha.numero,
      });
    }
    for (const motivo of conferirTrailerSpCsv(notas, trailer)) {
      itens.push({ arquivo: `${arquivo}#total`, formato: 'sp_csv', status: 'erro', motivo });
    }
    if (competencias.length > 1) {
      itens.push({
        arquivo: `${arquivo}#periodo`, formato: 'sp_csv', status: 'erro',
        motivo: `O CSV contém mais de uma competência (${competencias.join(', ')}). Exporte um mês por arquivo.`,
      });
    }
    return {
      arquivo, formato: 'sp_csv', header, trailer,
      competencia: competencias.length === 1 ? competencias[0] : null,
      importacaoZerada: notas.length === 0 && linhasErro.length === 0
        && trailer?.quantidade === 0 && trailer?.valorServicos === 0,
      itens,
      resumo: {
        totalLinhas: notas.length + linhasErro.length,
        ativas: itens.filter((item) => item.status === 'ok').length,
        canceladas: itens.filter((item) => item.status === 'cancelada').length,
        duplicadas: itens.filter((item) => item.status === 'duplicada').length,
        erros: itens.filter((item) => item.status === 'erro').length,
        trailerQuantidade: trailer?.quantidade ?? null,
        trailerValor: trailer?.valorServicos ?? null,
        competencia: competencias.length === 1 ? competencias[0] : null,
        zerado: notas.length === 0 && trailer?.quantidade === 0,
        sentido: sentidoArquivo,
      },
    };
  } catch (err) {
    return { arquivo, formato: 'sp_csv', status: 'erro', motivo: err.message || 'Erro ao ler CSV de São Paulo.', itens: [] };
  }
}

async function previewImportacao(userId, empresaId, conteudo, arquivo = 'arquivo', opts = {}) {
  if (isSpTxtExport(conteudo)) {
    return previewSpTxt(userId, empresaId, conteudo, arquivo);
  }
  if (isSpCsvExport(conteudo)) {
    return previewSpCsv(userId, empresaId, conteudo, arquivo);
  }
  if (isOsascoCsvExport(conteudo)) {
    return previewOsascoCsv(userId, empresaId, conteudo, arquivo);
  }
  // Botão único XML: detecta NFS-e × NF-e/NFC-e e emitida × tomada automaticamente.
  // opts.formato nfe_comercio ainda aceito (legado), mas não é mais necessário.
  if (opts.formato === 'nfe' || opts.formato === 'nfce' || opts.formato === 'nfe_comercio') {
    if (isNfeMercadoriaXml(conteudo)) {
      const item = await previewNfeMercadoria(userId, empresaId, conteudo, arquivo);
      return { arquivo, formato: item.formato || 'nfe', itens: [item], resumo: null };
    }
    // Arquivo não é comércio — tenta NFS-e no fluxo unificado
  }
  const item = await previewXml(userId, empresaId, conteudo, arquivo, {
    competenciaPasta: opts.competenciaPasta,
    anoHint: opts.anoHint,
    mesHint: opts.mesHint,
  });
  const itens = Array.isArray(item) ? item : [item];
  return { arquivo, formato: itens[0]?.formato || 'xml', itens, resumo: null };
}

async function importarNotaParsed(userId, empresaId, parsed, conteudoBruto, origem = 'xml', opts = {}) {
  const db = opts.db || pool;
  const empresa = opts.empresa || await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  parsed = anexarProveniencia(parsed, opts.canalImportacao || ({ adn: 'api', manual: 'manual', pgdas: 'pgdas' })[origem], opts.formatoImportacao);
  parsed = garantirChaveNfseSemChave(parsed, origem);

  const existenteMesmaChave = await buscarNotaPorChave(empresaId, parsed.chave_acesso, db);
  if (existenteMesmaChave) {
    const decEx = decryptFaturamentoRow(existenteMesmaChave);
    const dpe = decEx.dados_parseados || {};
    if (ehComplementoNfsePositivo(decEx, parsed)) {
      parsed.dados_parseados = {
        ...dpe,
        ...(parsed.dados_parseados || {}),
        complementoLayoutSieg: {
          versao: '2026-09-29-v1',
          criterio: 'mesma chave: representação anterior zerada e nova representação com valor fiscal',
          layoutAnterior: dpe.layoutDetectado || null,
          layoutAplicado: parsed.dados_parseados?.layoutDetectado || null,
        },
      };
      const encComplemento = encryptNotaPayload(parsed, conteudoBruto);
      const upd = await db.query(
        `UPDATE empresa_faturamento_notas
            SET situacao=$3, numero_nfse=$4, data_emissao=$5, data_competencia=$6,
                competencia=$7, tomador_doc=$8, tomador_nome=$9,
                descricao_servico=$10, valor_servico=$11, valor_receita=$11,
                valor_iss=$12, valor_liquido=$13, aliquota_iss=$14,
                codigo_servico=$15, xml_conteudo=$16, dados_parseados=$17,
                apenas_contabil=false, motivo_fiscal=NULL, atualizado_em=NOW()
          WHERE id=$1 AND empresa_id=$2
          RETURNING *`,
        [
          decEx.id, empresaId, parsed.situacao || 'ativa', parsed.numero_nfse,
          parsed.data_emissao, parsed.data_competencia, parsed.competencia,
          parsed.tomador_doc ? onlyDigits(parsed.tomador_doc).slice(0, 14) : null,
          encComplemento.tomador_nome, encComplemento.descricao_servico,
          Number(parsed.valor_servico) || 0, parsed.valor_iss, parsed.valor_liquido,
          parsed.aliquota_iss, parsed.codigo_servico, encComplemento.xml_conteudo,
          encComplemento.dados_parseados,
        ],
      );
      return shapeNota(upd.rows[0]);
    }
    const novoNormal = ehEmissaoNormalMercadoria(parsed.dados_parseados?.tpEmis);
    const exNormal = ehEmissaoNormalMercadoria(dpe.tpEmis);
    // Mesma chave: contingência já gravada → autorização no reimport substitui.
    if (!exNormal && novoNormal) {
      await db.query(
        `DELETE FROM empresa_faturamento_notas WHERE id = $1 AND empresa_id = $2`,
        [decEx.id, empresaId]
      );
    } else {
      const err = new Error('Esta nota já foi importada (chave duplicada).');
      err.status = 409;
      throw err;
    }
  }

  const conflito = await resolverConflitoMercadoria(empresaId, parsed, db);
  if (conflito?.tipo === 'duplicada') {
    const err = new Error(conflito.motivo || 'Cupom já importado (contingência/autorização).');
    err.status = 409;
    throw err;
  }
  if (conflito?.tipo === 'substituir' && conflito.row?.id) {
    await db.query(
      `DELETE FROM empresa_faturamento_notas WHERE id = $1 AND empresa_id = $2`,
      [conflito.row.id, empresaId]
    );
  }

  const sentido = normalizarSentido(opts.sentido || parsed._sentido || 'emitida');
  parsed = await enriquecerDevolucaoVendaRecebida(empresaId, parsed, sentido, origem, db);
  const receita = avaliarReceitaFiscal(parsed, { origem, sentido });
  const decisaoV2 = opts.decisaoV2 || null;
  const valorReceitaLegado = receita.temCfop || ['nfe', 'nfce', 'sat'].includes(String(origem).toLowerCase())
    ? receita.valorReceita
    : (Number(parsed.valor_servico) || 0);
  const valorReceita = decisaoV2 ? Number(decisaoV2.valorReceita) || 0 : valorReceitaLegado;
  // 100% não-receita (remessa/baixa/transf…) ou NF-e entrada (tpNF=0) → salva fora da base fiscal.
  // Devolução de venda (1202) é exceção: entra com valor_receita negativo e abate o total.
  let apenasContabil = decisaoV2
    ? (sentido === 'emitida' && !decisaoV2.inclui && parsed.situacao !== 'cancelada')
    : !!opts.apenasContabil;
  let motivoFiscal = decisaoV2
    ? `Importador Fiscal V2: ${(decisaoV2.regras || []).join(', ')}`
    : (opts.motivoFiscal || null);
  const devolucaoRecebida = parsed?.dados_parseados?.devolucaoVendaRecebida?.comprovada === true;
  const impactaFaturamento = decisaoV2
    ? decisaoV2.inclui === true
    : (sentido === 'emitida' || devolucaoRecebida);
  const tpNF = String(parsed?.dados_parseados?.tpNF || '').trim();
  if (!decisaoV2 && (receita.abateFaturamento || valorReceita < -0.009)) {
    apenasContabil = false;
    motivoFiscal = receita.motivo
      || 'Devolução de venda — abate a receita bruta no mês (Res. CGSN 140/2018 art. 17).';
  } else if (!decisaoV2) {
    if (!apenasContabil && sentido === 'emitida' && tpNF === '0') {
      apenasContabil = true;
      motivoFiscal = motivoFiscal
        || 'NF-e de entrada (tpNF=0) emitida pela empresa — salva fora do faturamento para auditoria/histórico.';
    }
    if (!apenasContabil && sentido === 'emitida' && receita.somenteNaoReceita) {
      apenasContabil = true;
      motivoFiscal = receita.motivo
        || 'CFOP não-receita — operação sem receita bruta (fora do faturamento).';
    }
  }

  const enc = encryptNotaPayload(parsed, conteudoBruto);
  // FK: user_id do JWT (central) pode não existir em users do tenant.
  const userIdFk = await resolveUserIdParaNota(userId);
  let ins;
  try {
    ins = await db.query(
    `INSERT INTO empresa_faturamento_notas (
       empresa_id, user_id, competencia, origem, situacao, sentido,
       numero_nfse, chave_acesso, data_emissao, data_competencia,
       tomador_doc, tomador_nome, descricao_servico,
       valor_servico, valor_receita, valor_iss, valor_liquido, aliquota_iss, codigo_servico,
       xml_conteudo, dados_parseados, apenas_contabil, impacta_faturamento, motivo_fiscal
     ) VALUES (
       $1,$2,$3,$4,$5,$6,
       $7,$8,$9,$10,
       $11,$12,$13,
       $14,$15,$16,$17,$18,$19,
       $20,$21,$22,$23,$24
     )
     ON CONFLICT (empresa_id, chave_acesso)
       WHERE chave_acesso IS NOT NULL AND chave_acesso <> ''
       DO NOTHING
     RETURNING *`,
    [
      empresaId,
      userIdFk,
      parsed.competencia,
      origem,
      parsed.situacao || 'ativa',
      sentido,
      parsed.numero_nfse,
      parsed.chave_acesso,
      parsed.data_emissao,
      parsed.data_competencia,
      parsed.tomador_doc ? onlyDigits(parsed.tomador_doc).slice(0, 14) : null,
      enc.tomador_nome,
      enc.descricao_servico,
      parsed.valor_servico,
      valorReceita,
      parsed.valor_iss,
      parsed.valor_liquido,
      parsed.aliquota_iss,
      parsed.codigo_servico,
      enc.xml_conteudo,
      enc.dados_parseados,
      apenasContabil,
      impactaFaturamento,
      motivoFiscal,
    ]
    );
    if (!ins.rowCount) {
      const err = new Error('Esta nota já foi importada (chave duplicada).');
      err.status = 409;
      throw err;
    }
  } catch (errIns) {
    if (ehDuplicadaImport(errIns)) {
      const err = new Error('Esta nota já foi importada (chave duplicada).');
      err.status = 409;
      throw err;
    }
    throw errIns;
  }

  return shapeNota(ins.rows[0]);
}

/** Duplicata (chave já no banco / contingência×autorizada) — não é falha do arquivo. */
function ehDuplicadaImport(err) {
  const msg = String(err?.message || err?.detail || '');
  return err?.status === 409
    || err?.code === '23505'
    || /já foi importada|chave duplicada|já importado|contingência|idx_fat_notas_chave_unica|duplicate key/i.test(msg);
}

/**
 * Erro DO DOCUMENTO (negócio: outro CNPJ, modelo não suportado, sem data…)
 * vs erro de infraestrutura (banco fora, cripto, bug) — só o segundo derruba
 * o arquivo inteiro. Erro de negócio sempre nasce com status 4xx aqui.
 */
function ehErroDeDocumento(err) {
  const st = Number(err?.status) || 0;
  return st >= 400 && st < 500;
}

/**
 * Importa TODOS os documentos de um envelope (LoteCFe SAT / enviNFe / lote NFS-e).
 * Um documento problemático — duplicado, de outro CNPJ, não classificável — é
 * pulado e contabilizado; NUNCA aborta os demais, que têm receita própria.
 * Só erro de infraestrutura propaga e derruba o arquivo.
 *
 * @param {{parsed: object, xml: string}[]} many
 * @param {{logInfo: object, notas: object[], falhas: object[], arquivoRotulo: string|null,
 *          resolverOrigem: (parsed: object) => string}} ctx
 */
async function importarDocsEnvelope(userId, empresaId, cnpjEmpresa, many, ctx) {
  const { logInfo, notas, falhas, arquivoRotulo, resolverOrigem, canalImportacao, formatoImportacao = 'xml' } = ctx;
  logInfo.docsNoArquivo = many.length;
  if (many.length === 1) {
    logInfo.chaveAcesso = many[0].parsed?.chave_acesso || null;
    logInfo.competencia = many[0].parsed?.competencia || null;
    logInfo.valor = many[0].parsed?.valor_servico ?? null;
  }

  let seq = 0;
  for (const { parsed: p, xml: bloco } of many) {
    seq += 1;
    try {
      if (p?._erroParse) {
        const err = new Error(p._erroParse);
        err.status = 400;
        throw err;
      }
      const origemN = resolverOrigem(p);
      const integridade = erroIntegridadeDocumento(p, origemN);
      if (integridade) {
        const err = new Error(integridade.motivo);
        err.status = 400;
        throw err;
      }
      const classifN = classificarNotaFiscal(p, cnpjEmpresa, origemN);
      if (classifN.status === 'erro' || !classifN.sentido) {
        const err = new Error(classifN.motivo || 'XML não pôde ser classificado para esta empresa.');
        err.status = 400;
        throw err;
      }
      const nota = await importarNotaParsed(
        userId, empresaId, p, bloco, origemN, { ...optsImportFromClassif(classifN), canalImportacao, formatoImportacao },
      );
      notas.push(nota);
      logInfo.notasGeradas += 1;
      if (nota?.id) logInfo.notaIds.push(nota.id);
    } catch (errDoc) {
      if (ehDuplicadaImport(errDoc)) {
        logInfo.duplicadas += 1;
        continue;
      }
      // Infra (sem status 4xx): insistir com os próximos só gera ruído.
      if (!ehErroDeDocumento(errDoc)) throw errDoc;

      logInfo.pulados += 1;
      const rotuloDoc = p?.chave_acesso
        ? `chave ${p.chave_acesso}`
        : `documento ${seq}/${many.length}`;
      const msg = `${rotuloDoc}: ${errDoc.message || 'documento inválido'}`;
      logInfo.motivosPulados.push(msg);
      falhas.push(arquivoRotulo ? { arquivo: arquivoRotulo, erro: msg } : { erro: msg });
    }
  }
}

/** Estado por arquivo do log de importação. */
function novoLogInfoArquivo() {
  return {
    docsNoArquivo: null,
    notasGeradas: 0,
    notaIds: [],
    duplicadas: 0,
    pulados: 0,
    motivosPulados: [],
    chaveAcesso: null,
    competencia: null,
    valor: null,
    erro: null,
  };
}

/** Motivo legível de um arquivo com documentos pulados/duplicados. */
function motivoParcial(logInfo, totalDocs) {
  const partes = [];
  if (logInfo.duplicadas > 0) partes.push(`${logInfo.duplicadas} já importado(s) antes`);
  if (logInfo.pulados > 0) {
    const amostra = logInfo.motivosPulados.slice(0, 3).join(' · ');
    const resto = logInfo.motivosPulados.length > 3
      ? ` (+${logInfo.motivosPulados.length - 3})`
      : '';
    partes.push(`${logInfo.pulados} pulado(s): ${amostra}${resto}`);
  }
  if (!partes.length) return null;
  return `${logInfo.notasGeradas} de ${totalDocs} documento(s) salvos — ${partes.join('; ')}.`;
}

async function confirmarImportacaoLegado(userId, empresaId, payload = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const cnpjEmpresa = onlyDigits(empresa.cnpj);
  const meta = payload.meta || {};

 // Log de importação é observação pura — nunca pode derrubar
  // nem alterar o resultado da importação. Toda gravação passa por safeLog.
  async function safeLog(fn) {
    try {
      await fn();
    } catch (logErr) {
      console.warn('[faturamento] log de importação falhou (ignorado):', logErr.message);
    }
  }

  if (payload.importacaoZerada) {
    const nomeArquivoZerado = payload.importacaoZerada.nomeArquivo || payload.importacaoZerada.arquivo || null;
    // .catch(): mesmo se abrirSessao falhar de um jeito que escape do try/catch
    // interno dela, a importação zerada segue (log é observação, nunca trava).
    const sessaoLogId = await abrirSessaoLogSegura({
      empresaId,
      userId,
      origem: 'sp_txt',
      rotulo: nomeArquivoZerado || 'Competência zerada',
    });
    const imp = await faturamentoImportacao.registrarImportacaoZerada(
      userId,
      empresaId,
      cnpjEmpresa,
      {
        ...payload.importacaoZerada,
        nomeArquivo: nomeArquivoZerado,
      },
    );
    await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: nomeArquivoZerado,
      docsNoArquivo: 0,
      notasGeradas: 0,
      resultado: 'fora_faturamento',
      motivo: `Competência ${imp?.competencia || ''} registrada como zerada (sem notas emitidas no período).`,
      competencia: imp?.competencia || null,
    }));
    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));
    return {
      salvos: 0,
      falhas: 0,
      duplicadas: 0,
      notas: [],
      erros: [],
      importacao: imp,
      zerado: true,
    };
  }

  const entradas = [];
  if (Array.isArray(payload.itens) && payload.itens.length) {
    entradas.push(...payload.itens);
  } else if (Array.isArray(payload.xmls)) {
    payload.xmls.forEach((xml) => entradas.push({ formato: 'xml', conteudo: xml }));
  }

  if (!entradas.length) {
    const err = new Error('Nenhuma nota para salvar. Para mês zerado, importe o TXT da prefeitura (header + trailer).');
    err.status = 400;
    throw err;
  }

  // Correlaciona blocos de uma mesma "pasta em blocos" (front reenvia o mesmo
  // logSessaoId em cada bloco/lote) — sem isso, cada bloco viraria 1 sessão.
  const correlationId = payload.logSessaoId || null;
 // logOrigem: quem chama sabe a origem melhor que a heurística (ex.:
  // manda 'sieg' — vem em blocos com correlationId, mas não é import de pasta).
  const origemSessao = payload.logOrigem
    || (meta.formato === 'sp_txt' || meta.formato === 'sp_csv' || meta.formato === 'osasco_csv'
      ? meta.formato
      : (correlationId ? 'pasta' : 'xml'));
  const rotuloSessao = payload.logRotulo
    || meta.nomeArquivo
    || (entradas.length === 1 ? (entradas[0]?.arquivo || null) : null)
    || `Importação (${entradas.length} arquivo(s))`;
  // .catch(): mesmo se abrirSessao falhar de um jeito que escape do try/catch
  // interno dela, a importação segue sem log (nunca pode travar aqui).
  const sessaoLogId = await abrirSessaoLogSegura({
    empresaId,
    userId,
    origem: origemSessao,
    rotulo: rotuloSessao,
    correlationId,
  });

  try {
    const { validarConteudoImport, basenameSeguro } = require('../../utils/faturamentoImportSeguranca');

    const notas = [];
    const falhas = [];
    let duplicadas = 0;

    // Duas passagens: 1) notas · 2) cancelamentos NF-e e SAT (mesmo lote).
    const entradasNota = [];
    const entradasEventoCanc = [];
    const entradasCancSat = [];
    for (const entrada of entradas) {
      let conteudo = entrada?.conteudo;
      if (!conteudo || typeof conteudo !== 'string') continue;
      conteudo = expandirAdSatSeBase64(conteudo);
      entrada.conteudo = conteudo;
      const gate = validarConteudoImport(conteudo, entrada.arquivo || 'arquivo.xml');
      if (!gate.ok) {
        falhas.push({
          arquivo: basenameSeguro(entrada.arquivo || 'arquivo'),
          erro: gate.error,
        });
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          conteudo,
          resultado: 'erro',
          motivo: gate.error,
        }));
        continue;
      }
      const eventoXml = detectarProcEventoNfe(conteudo);
      if (eventoXml) {
        if (isEventoCancelamento(eventoXml)) {
          entradasEventoCanc.push(entrada);
        } else {
          const motivoEvento = mensagemErroProcEventoNfe(eventoXml);
          falhas.push({
            arquivo: basenameSeguro(entrada.arquivo || 'arquivo'),
            erro: motivoEvento,
          });
          await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
            nomeArquivo: entrada.arquivo,
            conteudo,
            resultado: 'erro',
            motivo: motivoEvento,
          }));
        }
        continue;
      }
      if (isCfeCancXml(conteudo)) {
        entradasCancSat.push(entrada);
        // Misto (vendas + cancelamentos no mesmo XML): as vendas entram na
        // 1ª passagem (notas), os cancelamentos na 2ª — nessa ordem.
        if (isCfeSatXml(conteudo)) {
          entradasNota.push({ ...entrada, formato: 'sat', conteudo: semBlocosCanc(conteudo) });
        }
        continue;
      }
      const extra = detectarModeloFiscalExtra(conteudo);
      if (extra) {
        const motivoExtra = mensagemModeloExtra(extra);
        falhas.push({
          arquivo: basenameSeguro(entrada.arquivo || 'arquivo'),
          erro: motivoExtra,
        });
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          conteudo,
          resultado: 'erro',
          motivo: motivoExtra,
        }));
        continue;
      }
      entradasNota.push(entrada);
    }

    for (const entrada of entradasNota) {
      const conteudo = entrada?.conteudo;
 // DocsNoArquivo × notasGeradas é o par que denuncia envelope
      // lido pela metade — acumulado abaixo para cada formato múltiplo.
      const logInfo = novoLogInfoArquivo();
      const arquivoRotulo = basenameSeguro(entrada.arquivo || 'arquivo');
      try {
        let parsed;
        let origem = 'xml';
        let formatoClassif = 'xml';

        if (entrada.formato === 'sp_txt') {
          parsed = parseDetalheLine(conteudo, entrada.versaoLayout || meta.header?.versaoLayout || '004');
          origem = 'xml';
          formatoClassif = 'xml';
        } else if (entrada.formato === 'sp_csv' || isSpCsvExport(conteudo)) {
          const linha = String(conteudo || '').includes('\n')
            ? String(conteudo).split(/\r?\n/).find((item) => /^2\s*;/.test(item.trim()))
            : conteudo;
          const cabecalhos = Array.isArray(meta?.header?.cabecalhos) ? meta.header.cabecalhos : null;
          if (cabecalhos?.length) {
            parsed = parseDetalheLineSpCsv(linha || conteudo, cabecalhos);
          } else {
            // No fluxo normal o preview envia a linha já analisada. Para manter
            // o contrato leve, ela carrega um cabeçalho canônico interno.
            const csvTemCabecalho = isSpCsvExport(conteudo);
            if (!csvTemCabecalho) {
              const erro = new Error('CSV de São Paulo sem metadados do cabeçalho. Faça novamente a prévia do arquivo.');
              erro.status = 400;
              throw erro;
            }
            parsed = parseNfseSpCsvExport(conteudo, { nomeArquivo: entrada.arquivo }).notas[0];
          }
          origem = 'xml';
          formatoClassif = 'xml';
        } else if (entrada.formato === 'osasco_csv' || isOsascoCsvExport(conteudo)) {
          // Preview anexa a linha D; se vier o arquivo inteiro, pega a 1ª D.
          const linhaD = String(conteudo || '').includes('\n')
            ? String(conteudo).split(/\r?\n/).find((l) => /^D\s*;/i.test(l.trim()) || l.trim().toUpperCase().startsWith('D;'))
            : conteudo;
          parsed = parseDetalheLineOsasco(linhaD || conteudo);
          origem = 'xml';
          formatoClassif = 'xml';
        } else if (
          entrada.formato === 'sat'
          || isCfeSatXml(conteudo)
        ) {
          // Lote SAT: 1 XML → N cupons (espelho NFS-e many)
          await importarDocsEnvelope(userId, empresaId, cnpjEmpresa, parseCfeSatXmlMany(conteudo), {
            canalImportacao: origemSessao,
            logInfo,
            notas,
            falhas,
            arquivoRotulo,
            resolverOrigem: () => 'sat',
          });
          continue;
        } else if (
          entrada.formato === 'nfe'
          || entrada.formato === 'nfce'
          || entrada.formato === 'nfe_comercio'
          || isNfeMercadoriaXml(conteudo)
        ) {
          // enviNFe / multi nfeProc: 1 XML → N notas (espelho SAT/NFS-e many)
          await importarDocsEnvelope(userId, empresaId, cnpjEmpresa, parseNfeMercadoriaXmlMany(conteudo), {
            canalImportacao: origemSessao,
            logInfo,
            notas,
            falhas,
            arquivoRotulo,
            resolverOrigem: (p) => p._origemFaturamento || (entrada.formato === 'nfce' ? 'nfce' : 'nfe'),
          });
          continue;
        } else {
          // NFS-e: 1 XML ou lote com várias notas.
          // Sem data no XML: usa competência da pasta (preview já validou / front reenvia).
          const compPasta = String(entrada.competenciaPasta || entrada.competencia || '')
            .replace(/\D/g, '')
            .slice(0, 6) || null;
          let manyNfse;
          try {
            manyNfse = parseNfseXmlMany(conteudo, {
              arquivo: entrada.arquivo,
              competenciaPasta: compPasta || undefined,
            });
          } catch (errParse) {
            const msg = errParse.message || '';
            const compRetry = compPasta
              || competenciaFromArquivoPath(entrada.arquivo);
            if (compRetry && /sem data de emissão|XML sem data|competência \(data\)/i.test(msg)) {
              manyNfse = parseNfseXmlMany(conteudo, {
                arquivo: entrada.arquivo,
                competenciaPasta: compRetry,
              });
            } else {
              throw errParse;
            }
          }
          await importarDocsEnvelope(
            userId,
            empresaId,
            cnpjEmpresa,
            manyNfse,
            {
              logInfo,
              notas,
              falhas,
              arquivoRotulo,
              resolverOrigem: () => 'xml',
              canalImportacao: origemSessao,
            },
          );
          continue;
        }

        const classif = classificarNotaFiscal(parsed, cnpjEmpresa, formatoClassif);
        if (classif.status === 'erro' || !classif.sentido) {
          const err = new Error(classif.motivo || 'XML não pôde ser classificado para esta empresa.');
          err.status = 400;
          throw err;
        }

        const formatoDocumento = entrada.formato === 'sp_txt' ? 'sp_txt'
          : (entrada.formato === 'sp_csv' || isSpCsvExport(conteudo) ? 'sp_csv'
            : (entrada.formato === 'osasco_csv' || isOsascoCsvExport(conteudo) ? 'osasco_csv' : entrada.formato || meta.formato));
        const canalDocumento = origemSessao === 'sieg' ? 'sieg'
          : (['sp_txt', 'sp_csv', 'osasco_csv'].includes(formatoDocumento) ? formatoDocumento : origemSessao);
        const nota = await importarNotaParsed(userId, empresaId, parsed, conteudo, origem, { ...optsImportFromClassif(classif), canalImportacao: canalDocumento, formatoImportacao: formatoDocumento });
        notas.push(nota);
        logInfo.docsNoArquivo = 1;
        logInfo.notasGeradas = 1;
        if (nota?.id) logInfo.notaIds.push(nota.id);
        logInfo.chaveAcesso = parsed?.chave_acesso || null;
        logInfo.competencia = parsed?.competencia || null;
        logInfo.valor = parsed?.valor_servico ?? null;
      } catch (err) {
        // Duplicata (409) ≠ falha — conta em `duplicadas`, não em `falhas`.
        if (ehDuplicadaImport(err)) {
          logInfo.duplicadas += 1;
          logInfo.docsNoArquivo = logInfo.docsNoArquivo != null ? logInfo.docsNoArquivo : 1;
        } else {
          const msg = err.message || 'Falha ao salvar.';
          logInfo.erro = msg;
          if (falhas.length < 3) {
            console.error(`[faturamento] confirm-import falha ${falhas.length + 1}:`, msg);
          }
          falhas.push({ arquivo: arquivoRotulo, erro: msg });
        }
      } finally {
        duplicadas += logInfo.duplicadas;
        const totalDocs = logInfo.docsNoArquivo != null ? logInfo.docsNoArquivo : 1;
        let resultado;
        let motivo;
        if (logInfo.erro) {
          resultado = 'erro';
          motivo = logInfo.erro;
        } else if (logInfo.notasGeradas > 0) {
          resultado = 'salva';
          motivo = motivoParcial(logInfo, totalDocs);
        } else if (logInfo.pulados > 0) {
          // Nada salvo e nenhum duplicado: o arquivo inteiro é erro, mas o
          // motivo tem que dizer QUAL documento derrubou (não “arquivo ruim”).
          resultado = 'erro';
          motivo = `Nenhum documento salvo — ${logInfo.pulados} de ${totalDocs} pulado(s): `
            + logInfo.motivosPulados.slice(0, 3).join(' · ');
        } else if (logInfo.duplicadas > 0) {
          resultado = 'duplicada';
          motivo = 'Nota já importada anteriormente.';
        } else {
          resultado = 'erro';
          motivo = 'Nenhum documento reconhecido no arquivo.';
        }
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          // Sempre manda o conteúdo: o serviço usa pra sha256/tamanho em TODOS
          // os resultados e só persiste xml_conteudo quando resultado='erro'
          // (retenção — ver guardarXml em faturamento-import-log.service.js).
          conteudo,
          docsNoArquivo: totalDocs,
          notasGeradas: logInfo.notasGeradas,
          resultado,
          motivo,
          notaIds: logInfo.notaIds,
          chaveAcesso: logInfo.chaveAcesso,
          competencia: logInfo.competencia,
          valor: logInfo.valor,
        }));
      }
    }

    for (const entrada of entradasEventoCanc) {
      try {
        const nota = await aplicarEventoCancelamentoNfe(
          userId,
          empresaId,
          entrada.conteudo,
          entrada.arquivo || 'evento.xml',
        );
        if (nota) notas.push(nota);
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          conteudo: entrada.conteudo,
          docsNoArquivo: 1,
          notasGeradas: nota ? 1 : 0,
          resultado: 'cancelamento',
          motivo: 'Evento de cancelamento NF-e/NFC-e aplicado.',
          notaIds: nota?.id ? [nota.id] : [],
          chaveAcesso: nota?.chaveAcesso || null,
          competencia: nota?.competencia || null,
        }));
      } catch (err) {
        const msg = err.message || 'Falha ao aplicar cancelamento.';
        if (falhas.length < 3) {
          console.error(`[faturamento] confirm-import evento:`, msg);
        }
        falhas.push({
          arquivo: basenameSeguro(entrada.arquivo || 'evento'),
          erro: msg,
        });
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          conteudo: entrada.conteudo,
          docsNoArquivo: 1,
          notasGeradas: 0,
          resultado: 'erro',
          motivo: msg,
        }));
      }
    }

    for (const entrada of entradasCancSat) {
      try {
        const resultado = await aplicarCancelamentoCfeSat(
          userId,
          empresaId,
          entrada.conteudo,
          entrada.arquivo || 'adc.xml',
        );
        const lista = Array.isArray(resultado) ? resultado : (resultado ? [resultado] : []);
        for (const nota of lista) {
          if (nota) notas.push(nota);
        }
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          conteudo: entrada.conteudo,
          docsNoArquivo: lista.length || 1,
          notasGeradas: lista.length,
          resultado: 'cancelamento',
          motivo: `${lista.length || 0} cancelamento(s) SAT aplicado(s).`,
          notaIds: lista.map((n) => n?.id).filter(Boolean),
        }));
      } catch (err) {
        const msg = err.message || 'Falha ao aplicar cancelamento SAT.';
        if (falhas.length < 3) {
          console.error(`[faturamento] confirm-import CFeCanc:`, msg);
        }
        falhas.push({
          arquivo: basenameSeguro(entrada.arquivo || 'adc'),
          erro: msg,
        });
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: entrada.arquivo,
          conteudo: entrada.conteudo,
          docsNoArquivo: 1,
          notasGeradas: 0,
          resultado: 'erro',
          motivo: msg,
        }));
      }
    }

    const emitidas = notas.filter((n) => n.sentido !== 'tomada');
    const tomadasSalvas = notas.filter((n) => n.sentido === 'tomada');

    const competenciasXml = [...new Set(emitidas.map((n) => n.competencia).filter(Boolean))];
    if (competenciasXml.length) {
      await faturamentoPgdasSync.removerPgdasCompetencias(empresaId, competenciasXml);
    }

    if (meta.trailer && emitidas.length > 0) {
      const ativas = emitidas.filter((n) => n.situacao !== 'cancelada');
      const total = ativas.reduce((s, n) => s + (n.valorServico || 0), 0);
      if (meta.trailer.quantidade != null && meta.trailer.quantidade !== ativas.length) {
        const err = new Error(
          `Trailer do arquivo (${meta.trailer.quantidade}) ≠ notas emitidas salvas (${ativas.length}).`,
        );
        err.status = 400;
        throw err;
      }
      if (meta.trailer.valorServicos != null && Math.abs(meta.trailer.valorServicos - total) > 0.02) {
        const err = new Error(
          `Trailer R$ ${meta.trailer.valorServicos.toFixed(2)} ≠ notas emitidas salvas R$ ${total.toFixed(2)}.`,
        );
        err.status = 400;
        throw err;
      }
    }

    const importacoes = emitidas.length
      ? await faturamentoImportacao.registrarImportacoesDasNotas(
        userId,
        empresaId,
        cnpjEmpresa,
        emitidas,
        {
          // SIEG manda logOrigem='sieg' — carimbo por competência precisa
          // refletir o canal, senão o lote conta tudo como XML.
          origem: origemSessao === 'sieg'
            ? 'sieg'
            : (meta.formato === 'sp_txt' || meta.formato === 'sp_csv' || meta.formato === 'osasco_csv'
              ? meta.formato
              : 'xml_batch'),
          nomeArquivo: meta.nomeArquivo || null,
          header: meta.header || null,
          trailer: meta.trailer || null,
        },
      )
      : [];

    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));

    return {
      salvos: notas.length,
      falhas: falhas.length,
      duplicadas,
      notas,
      emitidas: emitidas.length,
      tomadas: tomadasSalvas.length,
      erros: falhas,
      importacoes,
    };
  } catch (errFatal) {
    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'abortada' }));
    throw errFatal;
  }
}

function payloadElegivelV2(payload) {
  if (payload?.importacaoZerada) return false;
  const entradas = Array.isArray(payload?.itens) ? payload.itens : [];
  if (!entradas.length) return false;
  return entradas.every((entrada) => {
    const formato = String(entrada?.formato || 'xml').toLowerCase();
    const conteudo = String(entrada?.conteudo || '').replace(/^\uFEFF/, '').trimStart();
    return !['sp_txt', 'sp_csv', 'osasco_csv'].includes(formato) && conteudo.startsWith('<');
  });
}

async function promoverPlanosV2(userId, empresaId, empresa, payload, preparada, db = pool) {
  const naTransacao = db !== pool;
  const notas = [];
  const notasSalvas = [];
  const erros = [];
  let duplicadas = 0;
  let feitos = 0;
  const sessaoLogId = naTransacao ? null : await abrirSessaoLogSegura({
    empresaId, userId, origem: payload.logOrigem === 'sieg' ? 'sieg' : 'xml',
    rotulo: payload.logRotulo || payload.meta?.nomeArquivo || 'Importador Fiscal V2',
    correlationId: payload.logSessaoId || null,
  });
  const porArquivo = new Map();
  try {
    for (const plano of preparada.planos) {
      const sentido = plano.decisaoV2.sentido === 'tomada' ? 'tomada' : 'emitida';
      const chaveArquivo = plano.arquivo || 'arquivo.xml';
      if (!porArquivo.has(chaveArquivo)) porArquivo.set(chaveArquivo, {
        conteudo: plano.conteudo, docs: 0, salvas: 0, duplicadas: 0, notaIds: [],
        competencia: plano.parsed.competencia, valor: 0, cancelamento: false,
      });
      const log = porArquivo.get(chaveArquivo);
      log.docs += 1;
      log.valor += Number(plano.parsed.valor_servico) || 0;
      log.cancelamento ||= plano.parsed.situacao === 'cancelada';
      try {
        const nota = await importarNotaParsed(
          userId, empresaId, plano.parsed, plano.conteudo, plano.origem,
          {
            sentido, decisaoV2: plano.decisaoV2, empresa, db,
            canalImportacao: payload.logOrigem === 'sieg' ? 'sieg' : 'xml',
            formatoImportacao: plano.parsed.dados_parseados?.layoutDetectado || plano.origem,
          },
        );
        if (nota) {
          notas.push(nota); notasSalvas.push(nota); log.salvas += 1;
          if (nota.id) log.notaIds.push(nota.id);
        }
      } catch (erro) {
        if (!ehDuplicadaImport(erro)) throw erro;
        duplicadas += 1;
        log.duplicadas += 1;
        // Reimportação pelo V2 também atualiza a decisão documental comprovada.
        // Isso é necessário para evento/cancelamento que chegou depois da nota.
        const chave = plano.parsed.chave_acesso;
        if (chave) {
          const apenasContabil = sentido === 'emitida' && !plano.decisaoV2.inclui
            && plano.parsed.situacao !== 'cancelada';
          const upd = await db.query(
          `UPDATE empresa_faturamento_notas
              SET situacao=$3, valor_receita=$4, apenas_contabil=$5,
                  impacta_faturamento=$6, motivo_fiscal=$7, atualizado_em=NOW()
            WHERE empresa_id=$1 AND chave_acesso=$2
            RETURNING *`,
          [
            empresaId, chave, plano.parsed.situacao,
            Number(plano.decisaoV2.valorReceita) || 0, apenasContabil,
            plano.decisaoV2.inclui === true,
            `Importador Fiscal V2: ${(plano.decisaoV2.regras || []).join(', ')}`,
          ],
          );
          if (upd.rows[0]) {
            const nota = shapeNota(upd.rows[0]);
            notas.push(nota);
            if (nota.id) log.notaIds.push(nota.id);
          }
        }
      }
      feitos += 1;
      if (typeof payload.onPlano === 'function') {
        try {
          payload.onPlano({
            total: preparada.planos.length,
            feitos,
            salvos: notasSalvas.length,
            duplicadas,
          });
        } catch { /* observação da tela */ }
      }
    }
    if (!naTransacao) await registrarLogPlanosV2(sessaoLogId, porArquivo, 'concluida');
  } catch (erro) {
    if (!naTransacao) await faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'abortada' });
    throw erro;
  }
  return resultadoPlanosV2(notas, duplicadas, erros, notasSalvas, porArquivo);
}

async function registrarLogPlanosV2(sessaoLogId, porArquivo, status) {
  if (!sessaoLogId) return { ok: false, arquivos: 0, falhas: 1, motivo: 'SESSAO_LOG_NAO_CRIADA' };
  let gravados = 0;
  let falhas = 0;
  for (const [arquivo, log] of porArquivo) {
    const id = await faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: arquivo, conteudo: log.conteudo,
      docsNoArquivo: log.docs, notasGeradas: log.salvas,
      resultado: log.salvas ? (log.cancelamento ? 'cancelamento' : 'salva') : 'duplicada',
      motivo: log.salvas ? 'Processado pelo Importador Fiscal V2.' : 'Nota já importada anteriormente.',
      notaIds: log.notaIds, competencia: log.competencia, valor: log.valor,
    });
    if (id) gravados += 1;
    else falhas += 1;
  }
  const sessao = await faturamentoImportLog.fecharSessao(sessaoLogId, { status });
  if (!sessao) falhas += 1;
  return { ok: falhas === 0, arquivos: gravados, falhas };
}

function resultadoPlanosV2(notas, duplicadas, erros, notasSalvas = [], porArquivo = null) {
  return {
    salvos: notasSalvas.length,
    falhas: erros.length, duplicadas, notas, notasSalvas,
    emitidas: notas.filter((nota) => nota.sentido !== 'tomada').length,
    tomadas: notas.filter((nota) => nota.sentido === 'tomada').length,
    erros, importacoes: [], motorImportacao: 'v2',
    _porArquivo: porArquivo,
  };
}

async function aplicarEfeitosPromocao(userId, empresaId, empresa, payload, resultado, db = pool) {
  const emitidas = (resultado.notas || []).filter((nota) => nota.sentido !== 'tomada'
    || (payload.competenciasParciais && nota.impactaFaturamento));
  const competencias = [...new Set(emitidas.map((nota) => nota.competencia).filter(Boolean))];
  if (competencias.length) await faturamentoPgdasSync.removerPgdasCompetencias(empresaId, competencias, db);
  resultado.importacoes = emitidas.length
    ? await faturamentoImportacao.registrarImportacoesDasNotas(
      userId, empresaId, onlyDigits(empresa.cnpj), emitidas,
      {
        origem: payload.logOrigem === 'sieg' ? 'sieg' : 'xml_batch',
        ...(payload.competenciasParciais ? { competenciasParciais: payload.competenciasParciais } : {}),
        nomeArquivo: payload.meta?.nomeArquivo || null,
        header: payload.meta?.header || null,
        trailer: payload.meta?.trailer || null,
      },
      db,
    ) : [];
  return resultado;
}

async function promoverPreparacaoV2(userId, empresaId, empresa, payload, preparada) {
  if (!preparada || preparada.estado !== 'pronto' || preparada.completa === false) {
    const erro = new Error('IMPORTADOR_V2_EXECUCAO_INCOMPLETA');
    erro.code = 'IMPORTADOR_V2_EXECUCAO_INCOMPLETA';
    erro.status = 422;
    erro.etapaV2 = 'preparacao';
    erro.bloqueios = preparada?.detalhesBloqueios?.length
      ? preparada.detalhesBloqueios
      : (preparada?.bloqueios || []);
    throw erro;
  }
  const { prepararStaging, promoverStaging, criarRepositorioStagingPostgres } = require('../importador-fiscal-v2');
  let etapaAtual = 'staging';
  const etapa = async (nome, estado, mensagem, resposta = null, ok = true) => {
    etapaAtual = nome;
    if (typeof payload.onEtapa !== 'function') return;
    try {
      await payload.onEtapa({ etapa: nome, estado, mensagem, resposta, ok });
    } catch { /* observação nunca altera a promoção */ }
  };
  let gravacao = null;
  let gravouNaTransacao = false;
  const repositorio = criarRepositorioStagingPostgres({
    pool,
    hooks: {
      aposGravarDestino: async ({ cliente }) => {
        gravouNaTransacao = true;
        await etapa('gravacao_notas', 'iniciada', 'Gravando as notas na transação V2.');
        gravacao = await promoverPlanosV2(userId, empresaId, empresa, payload, preparada, cliente);
        await etapa('gravacao_notas', 'concluida', 'Notas gravadas na transação V2.', {
          salvos: gravacao.salvos, duplicadas: gravacao.duplicadas, falhas: gravacao.falhas,
        });
        await etapa('efeitos_faturamento', 'iniciada', 'Atualizando competência e efeitos do faturamento.');
        gravacao = await aplicarEfeitosPromocao(userId, empresaId, empresa, payload, gravacao, cliente);
        await etapa('efeitos_faturamento', 'concluida', 'Competência e efeitos atualizados.', {
          importacoes: gravacao.importacoes?.length || 0,
        });
      },
    },
  });
  await etapa('staging', 'iniciada', 'Preparando o staging V2.');
  let staging;
  try {
    staging = await prepararStaging(preparada.projecoes, {
      repositorio, chaveExecucao: preparada.chaveExecucao,
    });
  } catch (erro) {
    erro.etapaV2 = etapaAtual;
    throw erro;
  }
  if (staging.estado !== 'pronto') {
    const erro = new Error('IMPORTADOR_V2_STAGING_BLOQUEADO');
    erro.code = 'IMPORTADOR_V2_STAGING_BLOQUEADO';
    erro.status = 422;
    erro.etapaV2 = 'staging';
    erro.bloqueios = staging.bloqueios;
    throw erro;
  }
  await etapa('staging', 'concluida', 'Staging V2 pronto.', {
    stagingId: staging.id, totais: staging.totais,
  });
  await etapa('promocao', 'iniciada', 'Promovendo o pacote em uma única transação.');
  try {
    await promoverStaging(staging.id, { repositorio });
  } catch (erro) {
    erro.etapaV2 = etapaAtual;
    throw erro;
  }
  if (!gravacao) {
    gravacao = await promoverPlanosV2(userId, empresaId, empresa, payload, preparada, pool);
    gravacao = await aplicarEfeitosPromocao(userId, empresaId, empresa, payload, gravacao, pool);
  } else if (gravouNaTransacao) {
    await etapa('promocao', 'concluida', 'Pacote V2 promovido e confirmado no banco.', {
      salvos: gravacao.salvos, duplicadas: gravacao.duplicadas, falhas: gravacao.falhas,
    });
    await etapa('log_importacao', 'iniciada', 'Gravando o resultado da importação.');
    const sessaoLogId = await abrirSessaoLogSegura({
      empresaId, userId, origem: payload.logOrigem === 'sieg' ? 'sieg' : 'xml',
      rotulo: payload.logRotulo || payload.meta?.nomeArquivo || 'Importador Fiscal V2',
      correlationId: payload.logSessaoId || null,
    });
    try {
      const logResultado = await registrarLogPlanosV2(sessaoLogId, gravacao._porArquivo || new Map(), 'concluida');
      if (!logResultado.ok) {
        gravacao.avisos = [...(gravacao.avisos || []), {
          codigo: 'IMPORTADOR_V2_LOG_INCOMPLETO', detalhe: logResultado,
        }];
        await etapa('log_importacao', 'falhou', 'As notas foram gravadas, mas o log da importação ficou incompleto.', logResultado, false);
      } else {
        await etapa('log_importacao', 'concluida', 'Resultado da importação gravado.', {
          sessaoId: sessaoLogId, arquivos: logResultado.arquivos,
        });
      }
    } catch (erroLog) {
      console.warn('[faturamento] log V2 pós-transação falhou (ignorado):', erroLog.message);
      await etapa('log_importacao', 'falhou', 'As notas foram gravadas, mas o log da importação falhou.', {
        erro: erroLog.message,
      }, false);
    }
  }
  if (gravacao && Object.hasOwn(gravacao, '_porArquivo')) delete gravacao._porArquivo;
  return gravacao;
}

function formatosNaoXml(payload) {
  const entradas = Array.isArray(payload?.itens) ? payload.itens : [];
  return entradas.some((entrada) => ['sp_txt', 'sp_csv', 'osasco_csv'].includes(String(entrada?.formato || '').toLowerCase()));
}

async function executarRevisaoXml(userId, empresa, escopo, payload) {
  const { prepararImportacaoHttp } = require('../importador-fiscal-v2');
  const { criarRevisao, listarRevisoes, consultarRevisao, gravarRevisao, descartarRevisao } = require('../importador-fiscal-v2/integracao/revisao-xml');
  const { acumularCorpus, fecharCorpus, descartarCorpus } = require('../importador-fiscal-v2/integracao/corpus-partes');
  const { v2Habilitado } = require('../importador-fiscal-v2/integracao/runtime');
  const { acao, id } = payload.revisaoXml;
  if (!v2Habilitado()) throw Object.assign(new Error('Importador Fiscal V2 desabilitado.'), { status: 503 });
  const corpus = { id: `revisao:${id}` };
  if (acao === 'listar') return listarRevisoes(pool, escopo);
  if (acao === 'consultar') return consultarRevisao(pool, escopo, id);
  if (acao === 'descartar_revisao') return descartarRevisao(pool, escopo, id);
  if (acao === 'cancelar_envio') {
    descartarCorpus(corpus.id, escopo);
    return { descartado: true };
  }
  if (acao === 'enviar') {
    if (!/^[a-f0-9-]{36}$/i.test(id) || !Array.isArray(payload.itens) || !payload.itens.length
        || formatosNaoXml(payload) || !payloadElegivelV2(payload)) {
      throw Object.assign(new Error('Envio de XML inválido.'), { status: 422 });
    }
    const recebido = acumularCorpus(corpus, payload.itens, escopo);
    if (!payload.revisaoXml.fechar) return { acumulado: true, recebidas: recebido.recebidas };
    const entradas = fecharCorpus(corpus, escopo);
    if (entradas.length !== payload.revisaoXml.total) {
      throw Object.assign(new Error('A quantidade recebida não confere com a seleção.'), { status: 422 });
    }
    const preparada = await prepararImportacaoHttp({ tenantId: escopo.tenantId, empresa, entradas, origem: 'manual' });
    return criarRevisao(pool, escopo, id, preparada);
  }
  if (acao !== 'gravar' || !id) throw Object.assign(new Error('Ação de revisão inválida.'), { status: 400 });
  const promotor = criarPromotorRevisaoV2(userId, empresa);
  const retorno = await gravarRevisao(pool, escopo, id, payload.revisaoXml, promotor.promover);
  const aviso = await promotor.registrarLog({ origem: 'xml', rotulo: 'XML com revisão' });
  if (aviso) retorno.aviso = aviso;
  return retorno;
}

/**
 * Gravação de uma seleção da Revisão XML, dentro da transação da revisão.
 * Usada pela tela de revisão e pela SIEG quando o pacote tem pendência por
 * documento: o que está limpo grava, o pendente fica na revisão.
 * `payloadBase.logOrigem = 'sieg'` mantém a origem SIEG no registro da competência.
 */
function criarPromotorRevisaoV2(userId, empresa, payloadBase = {}) {
  const { criarPlanoStaging } = require('../importador-fiscal-v2/staging/plano-staging');
  let log = null;
  let ultimaGravacao = null;
  async function promover(db, preparada, competenciasParciais, criadoEm) {
    const lote = criarPlanoStaging(preparada.projecoes, { chaveExecucao: preparada.chaveExecucao });
    if (lote.estado !== 'pronto') throw Object.assign(new Error('A seleção não está pronta para gravar.'), { status: 422, bloqueios: lote.bloqueios });
    const ativas = new Set(preparada.planos.filter((p) => p.parsed.situacao !== 'cancelada').map((p) => p.parsed.chave_acesso).filter(Boolean));
    const chaves = preparada.planos.map((p) => p.parsed.chave_acesso).filter(Boolean);
    const { rows } = await db.query(
      `SELECT chave_acesso, numero_nfse, situacao, atualizado_em FROM empresa_faturamento_notas
       WHERE empresa_id=$1 AND chave_acesso=ANY($2::varchar[]) ORDER BY id FOR UPDATE`,
      [empresa.id, chaves],
    );
    const conflito = rows.find((n) => (n.situacao === 'cancelada' && ativas.has(n.chave_acesso))
      || (n.atualizado_em && n.atualizado_em > criadoEm));
    if (conflito) throw Object.assign(new Error(`A nota ${conflito.numero_nfse || conflito.chave_acesso} mudou no faturamento. Confira a situação antes de gravá-la.`), { status: 409 });
    const gravacao = await promoverPlanosV2(userId, empresa.id, empresa, payloadBase, preparada, db);
    await aplicarEfeitosPromocao(userId, empresa.id, empresa, { ...payloadBase, competenciasParciais }, gravacao, db);
    log = gravacao._porArquivo;
    ultimaGravacao = gravacao;
    return gravacao;
  }
  /** Histórico de arquivos depois do COMMIT. Devolve o aviso, se o log falhar. */
  async function registrarLog({ origem = 'xml', rotulo = 'XML com revisão', correlationId = null } = {}) {
    if (!log) return null;
    const sessao = await abrirSessaoLogSegura({ empresaId: empresa.id, userId, origem, rotulo, correlationId });
    try {
      const status = await registrarLogPlanosV2(sessao, log, 'concluida');
      return status.ok ? null : 'As notas foram gravadas, mas o histórico de arquivos ficou incompleto.';
    } catch {
      return 'As notas foram gravadas, mas o histórico de arquivos ficou incompleto.';
    }
  }
  return { promover, registrarLog, gravacao: () => ultimaGravacao };
}

async function confirmarImportacao(userId, empresaId, payload = {}) {
  const { acumularCorpus, fecharCorpus, descartarCorpus } = require('../importador-fiscal-v2/integracao/corpus-partes');
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const { getTenantContext } = require('../../nucleo/tenant/tenant-context');
  const contexto = getTenantContext();
  const tenantId = String(contexto?.tenant?.slug || contexto?.tenant?.id || process.env.DEV_TENANT || 'tenant-local');
  const escopoCorpus = { tenantId, userId, empresaId };
  if (payload.revisaoXml) return executarRevisaoXml(userId, empresa, escopoCorpus, payload);
  if (payload?.descartarCorpus) {
    descartarCorpus(payload.descartarCorpus, escopoCorpus);
    return { descartado: true, salvos: 0, falhas: 0, duplicadas: 0, notas: [], motorImportacao: 'v2' };
  }
  if (payload?.importacaoZerada) return confirmarImportacaoLegado(userId, empresaId, payload);
  if (formatosNaoXml(payload)) return confirmarImportacaoLegado(userId, empresaId, payload);

  let efetivo = payload;
  if (payload?.corpus) {
    if (payload.corpus.fechar !== true) {
      const estado = acumularCorpus(payload.corpus, payload.itens || [], escopoCorpus);
      return { acumulado: true, ...estado, salvos: 0, falhas: 0, duplicadas: 0, notas: [], motorImportacao: 'v2' };
    }
    acumularCorpus(payload.corpus, payload.itens || [], escopoCorpus);
    efetivo = { ...payload, itens: fecharCorpus(payload.corpus, escopoCorpus) };
  }
  if (!payloadElegivelV2(efetivo)) {
    const erro = new Error('IMPORTADOR_V2_XML_INVALIDO');
    erro.code = 'IMPORTADOR_V2_XML_INVALIDO';
    erro.status = 422;
    throw erro;
  }
  const importadorV2 = require('../importador-fiscal-v2');
  const runtime = require('../importador-fiscal-v2/integracao/runtime');
  const origem = efetivo.logOrigem === 'sieg' ? 'sieg' : 'manual';
  runtime.habilitarEscopoAutorizado(tenantId, origem);

  const controlada = await importadorV2.executarImportacaoControlada({
    tenantId, origem, seletor: runtime.seletor, telemetria: runtime.telemetria,
    prepararV2: () => importadorV2.prepararImportacaoHttp({
      tenantId, empresa,
      entradas: efetivo.itens.map((entrada) => ({ arquivo: entrada.arquivo, conteudo: entrada.conteudo })),
      origem,
    }),
    promoverV2: (preparada) => promoverPreparacaoV2(userId, empresaId, empresa, efetivo, preparada),
  });
  return { ...controlada.resultado, motorImportacao: controlada.motor, motivoMotor: controlada.motivo };
}

async function importarXmlLegado(userId, empresaId, xmlRaw) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  xmlRaw = expandirAdSatSeBase64(xmlRaw);

 // Import-xml (1 clique = 1 arquivo = 1 sessão). Log é observação
  // pura — nunca derruba nem altera o resultado da importação.
  const sessaoLogId = await abrirSessaoLogSegura({
    empresaId,
    userId,
    origem: 'xml',
    rotulo: 'import.xml',
  });
  async function safeLog(fn) {
    try {
      await fn();
    } catch (logErr) {
      console.warn('[faturamento] log de importação falhou (ignorado):', logErr.message);
    }
  }

  try {
    const evento = detectarProcEventoNfe(xmlRaw);
    if (evento) {
      if (isEventoCancelamento(evento)) {
        const nota = await aplicarEventoCancelamentoNfe(userId, empresaId, xmlRaw, 'import.xml');
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: 'import.xml',
          docsNoArquivo: 1,
          notasGeradas: nota ? 1 : 0,
          resultado: 'cancelamento',
          motivo: 'Evento de cancelamento (NF-e/NFC-e/NFS-e) aplicado.',
          notaIds: nota?.id ? [nota.id] : [],
          chaveAcesso: nota?.chaveAcesso || null,
          competencia: nota?.competencia || null,
        }));
        await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));
        return nota;
      }
      const err = new Error(mensagemErroProcEventoNfe(evento));
      err.status = 400;
      throw err;
    }
    if (isCfeCancXml(xmlRaw)) {
      // Misto: grava as vendas antes de cancelar (o canc pode ser de uma delas).
      let vendasMisto = [];
      if (isCfeSatXml(xmlRaw)) {
        const soVendas = semBlocosCanc(xmlRaw);
        const logMisto = novoLogInfoArquivo();
        await importarDocsEnvelope(
          userId,
          empresaId,
          onlyDigits(empresa.cnpj),
          parseCfeSatXmlMany(soVendas),
          {
            logInfo: logMisto,
            canalImportacao: 'xml',
            notas: vendasMisto,
            falhas: [],
            arquivoRotulo: null,
            resolverOrigem: () => 'sat',
          },
        );
      }
      const resultado = await aplicarCancelamentoCfeSat(userId, empresaId, xmlRaw, 'import.xml');
      const lista = Array.isArray(resultado) ? resultado : (resultado ? [resultado] : []);
      if (vendasMisto.length) lista.unshift(...vendasMisto);
      await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
        nomeArquivo: 'import.xml',
        docsNoArquivo: lista.length || 1,
        notasGeradas: lista.length,
        resultado: 'cancelamento',
        motivo: vendasMisto.length
          ? `${vendasMisto.length} venda(s) + ${lista.length - vendasMisto.length} cancelamento(s) SAT no mesmo XML.`
          : `${lista.length || 0} cancelamento(s) SAT aplicado(s).`,
        notaIds: lista.map((n) => n?.id).filter(Boolean),
      }));
      await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));
      return vendasMisto.length ? lista : resultado;
    }
    const cnpjEmpresa = onlyDigits(empresa.cnpj);
    // Mesma regra do import de pasta: documento ruim não derruba o envelope.
    const importadas = [];
    const falhasDocs = [];
    const logInfo = novoLogInfoArquivo();
    let many;
    if (isCfeSatXml(xmlRaw)) {
      many = parseCfeSatXmlMany(xmlRaw);
      await importarDocsEnvelope(userId, empresaId, cnpjEmpresa, many, {
        canalImportacao: 'xml',
        logInfo,
        notas: importadas,
        falhas: falhasDocs,
        arquivoRotulo: null,
        resolverOrigem: () => 'sat',
      });
    } else if (isNfeMercadoriaXml(xmlRaw)) {
      many = parseNfeMercadoriaXmlMany(xmlRaw);
      await importarDocsEnvelope(userId, empresaId, cnpjEmpresa, many, {
        canalImportacao: 'xml',
        logInfo,
        notas: importadas,
        falhas: falhasDocs,
        arquivoRotulo: null,
        resolverOrigem: (p) => p._origemFaturamento || 'nfe',
      });
    } else {
      many = parseNfseXmlMany(xmlRaw);
      await importarDocsEnvelope(userId, empresaId, cnpjEmpresa, many, {
        canalImportacao: 'xml',
        logInfo,
        notas: importadas,
        falhas: falhasDocs,
        arquivoRotulo: null,
        resolverOrigem: () => 'xml',
      });
    }

    // Nada salvou: import de 1 clique tem que falhar na cara do usuário
    // (o motivo é o do documento, não “arquivo inválido”).
    if (!importadas.length) {
      const err = new Error(
        logInfo.duplicadas > 0 && !logInfo.pulados
          ? 'Esta nota já foi importada (chave duplicada).'
          : (logInfo.motivosPulados[0] || 'Nenhum documento pôde ser importado deste XML.'),
      );
      err.status = logInfo.duplicadas > 0 && !logInfo.pulados ? 409 : 400;
      throw err;
    }

    await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: 'import.xml',
      conteudo: xmlRaw,
      docsNoArquivo: many.length,
      notasGeradas: importadas.length,
      resultado: 'salva',
      motivo: motivoParcial(logInfo, many.length),
      notaIds: importadas.map((n) => n?.id).filter(Boolean),
      chaveAcesso: many.length === 1 ? many[0]?.parsed?.chave_acesso : null,
      competencia: many.length === 1 ? many[0]?.parsed?.competencia : null,
      valor: many.length === 1 ? many[0]?.parsed?.valor_servico : null,
    }));
    const resultado = importadas.length === 1 ? importadas[0] : importadas;
    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));
    return resultado;
  } catch (errFatal) {
    await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: 'import.xml',
      conteudo: xmlRaw,
      resultado: 'erro',
      motivo: errFatal.message || 'Erro ao importar XML.',
    }));
    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'abortada' }));
    throw errFatal;
  }
}

async function importarXml(userId, empresaId, xmlRaw) {
  const conteudo = expandirAdSatSeBase64(xmlRaw);
  if (!String(conteudo || '').replace(/^\uFEFF/, '').trimStart().startsWith('<')) {
    const erro = new Error('IMPORTADOR_V2_XML_INVALIDO');
    erro.code = 'IMPORTADOR_V2_XML_INVALIDO';
    erro.status = 422;
    throw erro;
  }
  const resultado = await confirmarImportacao(userId, empresaId, {
    itens: [{ formato: 'xml', conteudo, arquivo: 'import.xml' }],
    logOrigem: 'xml', logRotulo: 'import.xml',
  });
  if (!resultado) return null;
  if (!resultado.notas?.length) {
    const duplicada = Number(resultado.duplicadas) > 0 && Number(resultado.falhas) === 0;
    const erro = new Error(duplicada
      ? 'Esta nota já foi importada (chave duplicada).'
      : (resultado.erros?.[0]?.erro || 'Nenhum documento pôde ser importado deste XML.'));
    erro.status = duplicada ? 409 : 400;
    throw erro;
  }
  return resultado.notas.length === 1 ? resultado.notas[0] : resultado.notas;
}

async function lancamentoManual(userId, empresaId, body) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

 // Lançamento manual (1 clique = 1 nota = 1 sessão). Log é
  // observação pura — nunca derruba nem altera o resultado do lançamento.
  const sessaoLogId = await abrirSessaoLogSegura({
    empresaId,
    userId,
    origem: 'manual',
    rotulo: body.descricaoServico || body.descricao || 'Lançamento manual',
  });
  async function safeLog(fn) {
    try {
      await fn();
    } catch (logErr) {
      console.warn('[faturamento] log de importação falhou (ignorado):', logErr.message);
    }
  }

  try {
    const valor = Number(String(body.valorServico || body.valor || '').replace(',', '.'));
    if (!valor || valor <= 0) {
      const err = new Error('Informe um valor de serviço válido.');
      err.status = 400;
      throw err;
    }

    const aliquotaIssPadrao = Number(process.env.ALIQUOTA_ISS_PADRAO || 0.02);
    let valorIss = body.valorIss != null ? Number(String(body.valorIss).replace(',', '.')) : null;
    if (valorIss == null && isLucroPresumido(empresa.regime_tributario)) {
      valorIss = Math.round(valor * aliquotaIssPadrao * 100) / 100;
    }

    let competencia = body.competencia ? String(body.competencia).replace(/\D/g, '').slice(0, 6) : null;
    const dataEmissao = parseDate(body.dataEmissao) || null;
    if (!competencia && dataEmissao) competencia = competenciaFromDate(dataEmissao);
    if (!competencia || competencia.length !== 6) {
      const err = new Error('Informe competência (AAAAMM) ou data de emissão.');
      err.status = 400;
      throw err;
    }

    const enc = encryptNotaManualCampos({
      tomadorNome: body.tomadorNome || body.descricao || null,
      descricaoServico: body.descricaoServico || body.descricao || 'Lançamento manual',
      dadosParseados: anexarProveniencia({ dados_parseados: { observacao: body.observacao || null } }, 'manual', 'manual').dados_parseados,
    });
    const userIdFk = await resolveUserIdParaNota(userId);
    const ins = await pool.query(
      `INSERT INTO empresa_faturamento_notas (
         empresa_id, user_id, competencia, origem,
         data_emissao, data_competencia,
         tomador_doc, tomador_nome, descricao_servico,
         valor_servico, valor_receita, valor_iss, aliquota_iss, dados_parseados
       ) VALUES ($1,$2,$3,'manual',$4,$5,$6,$7,$8,$9,$9,$10,$11,$12)
       RETURNING *`,
      [
        empresaId,
        userIdFk,
        competencia,
        dataEmissao,
        dataEmissao,
        body.tomadorDoc ? String(body.tomadorDoc).replace(/\D/g, '').slice(0, 14) : null,
        enc.tomador_nome,
        enc.descricao_servico,
        valor,
        valorIss,
        valorIss != null ? aliquotaIssPadrao : null,
        enc.dados_parseados,
      ]
    );

    await faturamentoPgdasSync.removerPgdasCompetencias(empresaId, [competencia]);

    const nota = shapeNota(ins.rows[0]);
    await faturamentoImportacao.registrarImportacoesDasNotas(
      userId,
      empresaId,
      onlyDigits(empresa.cnpj),
      [nota],
      { origem: 'manual' },
    );

    await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: 'Lançamento manual',
      docsNoArquivo: 1,
      notasGeradas: 1,
      resultado: 'salva',
      notaIds: [nota.id],
      competencia: nota.competencia,
      valor: nota.valorServico,
    }));
    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));

    return nota;
  } catch (errFatal) {
    await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: 'Lançamento manual',
      docsNoArquivo: 1,
      notasGeradas: 0,
      resultado: 'erro',
      motivo: errFatal.message || 'Erro ao lançar faturamento manual.',
    }));
    await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'abortada' }));
    throw errFatal;
  }
}

async function excluirNota(userId, empresaId, notaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const r = await pool.query(
    `DELETE FROM empresa_faturamento_notas
     WHERE id = $1 AND empresa_id = $2
     RETURNING id`,
    [notaId, empresaId]
  );
  return r.rowCount > 0;
}

/**
 * Marca/desmarca uma nota como APENAS CONTÁBIL (fora da base fiscal).
 * Não apaga nada — só muda a flag e guarda o motivo (auditável).
 * Se `competencia` vier, aplica ao MÊS inteiro (todas as notas ativas da competência).
 */
async function marcarTributacaoNota(userId, empresaId, { notaId, competencia, apenasContabil, motivo }) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const flag = !!apenasContabil;
  const motivoFinal = flag ? (motivo || null) : null; // ao voltar a tributar, limpa o motivo

  if (competencia) {
    const r = await pool.query(
      `UPDATE empresa_faturamento_notas
          SET apenas_contabil = $3, motivo_fiscal = $4
        WHERE empresa_id = $1 AND competencia = $2 AND COALESCE(situacao, 'ativa') <> 'cancelada'
        RETURNING id`,
      [empresaId, String(competencia), flag, motivoFinal]
    );
    return { afetadas: r.rowCount, competencia: String(competencia), apenasContabil: flag };
  }

  const r = await pool.query(
    `UPDATE empresa_faturamento_notas
        SET apenas_contabil = $3, motivo_fiscal = $4
      WHERE id = $1 AND empresa_id = $2
      RETURNING id`,
    [notaId, empresaId, flag, motivoFinal]
  );
  if (!r.rowCount) return null;
  return { afetadas: 1, notaId: Number(notaId), apenasContabil: flag };
}

async function totaisPorCompetencias(userId, empresaId, competencias) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const lista = (competencias || []).filter((c) => String(c).length === 6);
  if (!lista.length) return {};

  const r = await pool.query(
    `SELECT competencia, COALESCE(SUM(${SQL_VALOR_FAT}), 0)::float AS total
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1
       AND competencia = ANY($2::text[])
       AND COALESCE(situacao, 'ativa') <> 'cancelada'
       AND COALESCE(apenas_contabil, false) = false
       AND ${SQL_RECEITA_DOCUMENTAL}
     GROUP BY competencia`,
    [empresaId, lista]
  );

  const mapa = {};
  lista.forEach((c) => {
    mapa[c] = 0;
  });
  r.rows.forEach((row) => {
    mapa[row.competencia] = Number(row.total) || 0;
  });
  return mapa;
}

/**
 * Reparseia o XML gravado para montar o detalhe “tipo DANFE/NFS-e”
 * sem alterar o banco (notas antigas ganham campos novos do parser atual).
 */
function enriquecerDetalheXml(nota) {
  if (!nota) return nota;
  const xml = nota.xmlConteudo;
  let fresh = null;
  if (xml) {
    try {
      if (isCfeSatXml(xml)) fresh = parseCfeSatXml(xml);
      else if (isNfeMercadoriaXml(xml)) fresh = parseNfeMercadoriaXml(xml);
      else fresh = parseNfseXml(xml);
    } catch {
      fresh = null;
    }
  }
  const dpDb = nota.dadosParseados || {};
  const dpFresh = fresh?.dados_parseados || {};
  const dp = { ...dpDb, ...dpFresh };
  if (fresh?.itens?.length) {
    // prioriza itens do reparse (mais campos)
  } else if (Array.isArray(dp.itens) && dp.itens.length && !nota.itens?.length) {
    // ok
  }
  const itensFresh = Array.isArray(dpFresh.itens) && dpFresh.itens.length
    ? dpFresh.itens
    : (nota.itens || dp.itens || []);

  const tomada = nota.sentido === 'tomada';
  const comercio = nota.familia === 'comercio'
    || nota.origem === 'nfe'
    || nota.origem === 'nfce'
    || nota.origem === 'sat'
    || dp.layoutDetectado === 'nfe'
    || dp.layoutDetectado === 'nfce'
    || dp.layoutDetectado === 'sat';
  const tipoKey = tomada ? 'tomada' : comercio ? 'comercio' : 'servico';
  const tipoLabel = tomada
    ? 'Tomador'
    : (comercio ? 'Comércio' : 'Prestação de serviço');

  return {
    ...nota,
    prestadorNome: nota.prestadorNome || fresh?.prestador_nome || dp.razaoPrestador || null,
    prestadorDoc: nota.prestadorDoc || fresh?.prestador_doc || dp.cnpjPrestador || null,
    tomadorNome: nota.tomadorNome || fresh?.tomador_nome || null,
    tomadorDoc: nota.tomadorDoc || fresh?.tomador_doc || null,
    descricaoServico: nota.descricaoServico || fresh?.descricao_servico || null,
    valorIss: nota.valorIss != null ? nota.valorIss : (fresh?.valor_iss ?? null),
    valorLiquido: nota.valorLiquido != null ? nota.valorLiquido : (fresh?.valor_liquido ?? null),
    aliquotaIss: nota.aliquotaIss != null ? nota.aliquotaIss : (fresh?.aliquota_iss ?? null),
    codigoServico: nota.codigoServico || fresh?.codigo_servico || null,
    dadosParseados: dp,
    itens: itensFresh,
    tipoKey,
    tipoLabel,
    detalheCompleto: true,
  };
}

async function buscarNota(userId, empresaId, notaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const r = await pool.query(
    `SELECT * FROM empresa_faturamento_notas
      WHERE empresa_id = $1 AND id = $2`,
    [empresaId, notaId]
  );
  if (!r.rows[0]) return { empresa, nota: null };
  const [comCanal] = await carregarCanaisDoLog(pool, empresaId, r.rows);
  const nota = enriquecerDetalheXml(shapeNota(comCanal, { comXml: true }));
  return { empresa, nota };
}

module.exports = {
  listarMes,
  ultimaCompetencia,
  coberturaRbt12Lote,
  janelaRbt12Competencias,
  resumoCurvas,
  resumoCarteira,
  previewXml,
  previewSpTxt,
  previewSpCsv,
  previewOsascoCsv,
  previewImportacao,
  confirmarImportacao,
  promoverPreparacaoV2,
  criarPromotorRevisaoV2,
  importarXml,
  importarNotaParsed,
  resolveUserIdParaNota,
  aplicarEventoCancelamentoNfe,
  aplicarCancelamentoCfeSat,
  lancamentoManual,
  excluirNota,
  marcarTributacaoNota,
  totaisPorCompetencias,
  buscarNota,
  listarChavesImportadas,
  classificarNotaPorCfop,
  avaliarReceitaFiscal,
  ehComplementoNfsePositivo,
  shapeNota,
  familiaNota,
  tipoForaFaturamento,
  labelTipoFora,
  agruparForaFaturamento,
  TIPO_FORA_ORDEM,
  TIPO_FORA_LABEL,
  chavesCandidatasBusca,
};
