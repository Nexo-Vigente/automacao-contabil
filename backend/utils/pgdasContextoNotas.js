/**
 * Monta contexto completo de notas fiscais para consultor PGDAS (IA).
 * Genérico — SP TXT, XML ABRASF/SIGISS/nacional, lançamento manual.
 */
const { parseDetalheLine, isSpTxtExport } = require('./nfseSpTxtParse');
const { parseNfseXml } = require('./nfseXmlParse');
const {
  classificarServicoNota,
  inferirIssTransporte,
} = require('./pgdasClassificacaoServico');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function trimOrNull(v) {
  const s = String(v || '').trim();
  return s || null;
}

function parseUfCep(raw) {
  const chunk = String(raw || '').trim();
  const m = chunk.match(/([A-Z]{2})(\d{8})/);
  if (!m) return { uf: null, cep: null };
  return { uf: m[1], cep: m[2] };
}

/** Re-parse XML armazenado em xml_conteudo. */
function enriquecerDeXml(conteudoBruto) {
  const raw = String(conteudoBruto || '').trim();
  if (!raw.startsWith('<')) return null;
  try {
    const p = parseNfseXml(raw);
    return p.dados_parseados || null;
  } catch {
    return null;
  }
}

function resumirDadosParseados(dp) {
  if (!dp || typeof dp !== 'object') return null;
  const omit = new Set(['discriminacao', 'xml', 'raw']);
  const out = {};
  for (const [k, v] of Object.entries(dp)) {
    if (omit.has(k) || v == null || v === '') continue;
    if (typeof v === 'object') {
      const s = JSON.stringify(v);
      if (s.length > 500) continue;
      out[k] = v;
    } else {
      out[k] = v;
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Re-parse linha SP TXT armazenada em xml_conteudo. */
function enriquecerDeSpTxt(conteudoBruto) {
  const line = String(conteudoBruto || '').split(/\r?\n/)[0];
  if (!line.startsWith('2') || line.length < 800) return null;
  try {
    const p = parseDetalheLine(line);
    return p.dados_parseados || null;
  } catch {
    return null;
  }
}

/** Indícios de local de execução na discriminação (obra, evento, endereço). */
function extrairIndiciosLocalPrestacao(texto) {
  const t = String(texto || '');
  const indicios = [];
  const patterns = [
    { re: /evento\s*:\s*([^|\n]{3,80})/i, label: 'evento' },
    { re: /obra\s*:\s*([^|]+)/i, label: 'obra' },
    { re: /endere[cç]o da obra\s*:\s*([^|]+)/i, label: 'endereco_obra' },
    { re: /endere[cç]o de entrega\s*:\s*([^|]+)/i, label: 'endereco_entrega' },
    { re: /per[ií]odo de\s*([^|]+)/i, label: 'periodo' },
    { re: /munic[ií]pio\s*:\s*([^|]+)/i, label: 'municipio' },
    { re: /cidade\s*:\s*([^|]+)/i, label: 'cidade' },
  ];
  for (const { re, label } of patterns) {
    const m = t.match(re);
    if (m?.[1]) {
      let valor = m[1].trim();
      if (label === 'evento') {
        valor = valor.split(/\s+Dados\b/i)[0].trim();
      }
      if (label === 'periodo') {
        valor = valor.split(/\s+Evento\s*:/i)[0].trim();
      }
      indicios.push({ tipo: label, valor: valor.slice(0, 120) });
    }
  }
  return indicios;
}

/**
 * Enriquece uma linha de empresa_faturamento_notas para contexto IA.
 * @param {object} row — linha do banco
 * @param {object} empresa — { municipio, uf, cnpj, razaoSocial }
 */
function enriquecerNotaFaturamento(row, empresa = {}, opts = {}) {
  const dp = row.dados_parseados && typeof row.dados_parseados === 'object' ? { ...row.dados_parseados } : {};
  const bruto = row.xml_conteudo || row.xmlConteudo || null;

  if (bruto && (dp.layoutDetectado === 'sp_txt_v004' || isSpTxtExport(bruto))) {
    const sp = enriquecerDeSpTxt(bruto);
    if (sp) Object.assign(dp, sp);
  } else if (bruto && String(bruto).trim().startsWith('<')) {
    const xmlDp = enriquecerDeXml(bruto);
    if (xmlDp) Object.assign(dp, xmlDp);
  }

  const descricao = row.descricao_servico || row.descricaoServico || '';
  const indiciosLocal = extrairIndiciosLocalPrestacao(descricao);

  const prestadorMunicipio = trimOrNull(dp.prestadorMunicipio) || trimOrNull(empresa.municipio);
  const prestadorUf = trimOrNull(dp.prestadorUf || empresa.uf);

  const tomadorMunicipio = trimOrNull(dp.tomadorMunicipio);
  const tomadorUf = trimOrNull(dp.tomadorUf);
  const tomadorDoc = onlyDigits(row.tomador_doc || row.tomadorDoc) || null;

  let issDevidoMunicipio = null;
  if (prestadorMunicipio && tomadorMunicipio) {
    const pm = prestadorMunicipio.toUpperCase().normalize('NFD').replace(/\p{M}/gu, '');
    const tm = tomadorMunicipio.toUpperCase().normalize('NFD').replace(/\p{M}/gu, '');
    if (pm === tm) issDevidoMunicipio = 'prestador';
    else issDevidoMunicipio = 'analise_lc116_local_execucao';
  }

  const base = {
    id: row.id,
    numeroNfse: row.numero_nfse || row.numeroNfse,
    competencia: row.competencia,
    origem: row.origem,
    dataEmissao: row.data_emissao || row.dataEmissao,
    situacao: row.situacao || 'ativa',
    codigoServico: row.codigo_servico || row.codigoServico,
    descricaoServico: descricao,
    valorServico: row.valor_servico != null ? Number(row.valor_servico) : Number(row.valorServico || 0),
    valorIss: row.valor_iss != null ? Number(row.valor_iss) : row.valorIss != null ? Number(row.valorIss) : null,
    aliquotaIss: row.aliquota_iss != null ? Number(row.aliquota_iss) : row.aliquotaIss != null ? Number(row.aliquotaIss) : null,
    valorLiquido: row.valor_liquido != null ? Number(row.valor_liquido) : null,
    issRetido: dp.issRetido === true || dp.iss_retido === true,
    tomadorDoc,
    tomadorNome: row.tomador_nome || row.tomadorNome,
    tomadorLogradouro: trimOrNull(dp.tomadorLogradouro),
    tomadorComplemento: trimOrNull(dp.tomadorComplemento),
    tomadorBairro: trimOrNull(dp.tomadorBairro),
    tomadorMunicipio,
    tomadorUf,
    tomadorCep: trimOrNull(dp.tomadorCep),
    prestadorCnpj: trimOrNull(dp.cnpjPrestador || empresa.cnpj),
    prestadorIm: trimOrNull(dp.imPrestador),
    prestadorRazao: trimOrNull(dp.razaoPrestador || empresa.razaoSocial),
    prestadorMunicipio,
    prestadorUf,
    layoutDetectado: dp.layoutDetectado || row.origem,
    indiciosLocalPrestacao: indiciosLocal,
    issDevidoMunicipioInferido: issDevidoMunicipio,
    dadosParseados: dp,
  };

  base.classificacaoPgdas = classificarServicoNota(base, { cnaes: opts.cnaes });
  base.issTransporte = inferirIssTransporte(base);

  return base;
}

function formatMoeda(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toFixed(2);
}

/**
 * Texto estruturado para prompt IA — uma nota.
 */
function formatarNotaParaPrompt(n, idx) {
  const linhas = [
    `### Nota ${idx + 1} — NF ${n.numeroNfse || '—'} | competência ${n.competencia || '—'} | origem ${n.origem || '—'}`,
    `- Emissão: ${n.dataEmissao ? String(n.dataEmissao).slice(0, 10) : '—'} | Situação: ${n.situacao || 'ativa'}`,
    `- Prestador: ${n.prestadorRazao || '—'} | CNPJ ${n.prestadorCnpj || '—'} | IM ${n.prestadorIm || '—'}`,
    `- Prestador sede: ${n.prestadorMunicipio || '—'}/${n.prestadorUf || '—'}`,
    `- Tomador: ${n.tomadorNome || '—'} | doc ${n.tomadorDoc || 'sem doc'}`,
    `- Tomador endereço: ${[n.tomadorLogradouro, n.tomadorComplemento, n.tomadorBairro].filter(Boolean).join(' | ') || '—'}`,
    `- Tomador município/UF/CEP: ${n.tomadorMunicipio || '—'}/${n.tomadorUf || '—'} ${n.tomadorCep || ''}`.trim(),
    `- Código serviço municipal/LC: ${n.codigoServico || '—'}`,
    `- Valor serviço: R$ ${formatMoeda(n.valorServico)} | ISS R$ ${formatMoeda(n.valorIss)} | alíquota ISS ${n.aliquotaIss ?? '—'}% | ISS retido: ${n.issRetido ? 'SIM' : 'NÃO'}`,
    `- Layout parser: ${n.layoutDetectado || '—'}`,
  ];

  if (n.classificacaoPgdas?.lc116) {
    linhas.push(
      `- LC 116 inferida: ${n.classificacaoPgdas.lc116} (${n.classificacaoPgdas.lc116Fonte || '—'})`
    );
  }
  if (n.classificacaoPgdas?.itemManualPgdas) {
    linhas.push(
      `- Item Manual PGDAS-D: ${n.classificacaoPgdas.itemManualPgdas} | ids permitidos: ${n.classificacaoPgdas.idsPermitidos || '—'} | PROIBIDO: ${n.classificacaoPgdas.idsProibidos || '—'}`
    );
    if (n.classificacaoPgdas.observacao) {
      linhas.push(`- Orientação classificação: ${n.classificacaoPgdas.observacao}`);
    }
  }
  if (n.issTransporte?.fonte) {
    linhas.push(
      `- ISS transporte (LC 116 local prestação): ${n.issTransporte.fonte}${n.issTransporte.municipioProvavel ? ` → provável ${n.issTransporte.municipioProvavel}/${n.issTransporte.uf}` : ''}`
    );
  }

  if (n.indiciosLocalPrestacao?.length) {
    linhas.push(
      `- Indícios local execução (discriminação): ${n.indiciosLocalPrestacao.map((i) => `${i.tipo}=${i.valor}`).join('; ')}`
    );
  }

  if (n.issDevidoMunicipioInferido) {
    linhas.push(`- Inferência ISS (tomador vs prestador): ${n.issDevidoMunicipioInferido}`);
  }

  const desc = String(n.descricaoServico || '').trim();
  if (desc) {
    linhas.push(`- Discriminação completa: ${desc}`);
  }

  const dpResumo = resumirDadosParseados(n.dadosParseados);
  if (dpResumo) {
    linhas.push(`- Campos parseados (XML/TXT): ${JSON.stringify(dpResumo)}`);
  }

  return linhas.join('\n');
}

function formatarNotasParaPromptIa(notas, empresa, cnaes = []) {
  const enriched = (notas || []).map((row) => {
    if (row.classificacaoPgdas) return row;
    return enriquecerNotaFaturamento(row, empresa, { cnaes });
  });

  if (!enriched.length) {
    return '(Nenhuma nota xml/manual nesta competência — não inferir atividade só por CNAE.)';
  }

  const tomadoresUnicos = [...new Set(enriched.map((n) => n.tomadorDoc).filter(Boolean))];
  const codigosUnicos = [...new Set(enriched.map((n) => n.codigoServico).filter(Boolean))];
  const total = enriched.reduce((s, n) => s + (n.valorServico || 0), 0);

  const header = [
    `Resumo competência: ${enriched.length} nota(s) | ${tomadoresUnicos.length} tomador(es) | códigos: ${codigosUnicos.join(', ') || '—'} | total R$ ${formatMoeda(total)}`,
    tomadoresUnicos.length
      ? `Tomadores (CNPJ/CPF): ${tomadoresUnicos.join(', ')}`
      : 'Tomadores: sem documento nas notas',
    '',
  ].join('\n');

  return header + enriched.map(formatarNotaParaPrompt).join('\n\n');
}

function formatarEmpresaParaPromptIa(empresa, cnaes, anexosSimples) {
  const cnaesTxt = (cnaes || [])
    .map(
      (c) =>
        `- ${c.principal ? '[PRINCIPAL] ' : ''}${c.codigo}: ${c.descricao || '—'} | Anexo SN: ${c.simples?.anexo || '—'} | Fator R: ${c.simples?.tem_fator_r ? 'sim' : 'não'}`
    )
    .join('\n');

  return [
    `# EMPRESA PRESTADORA`,
    `Razão: ${empresa.razaoSocial || '—'}`,
    `CNPJ: ${empresa.cnpj || '—'}`,
    `Regime: ${empresa.regime || '—'}`,
    `Sede (município/UF): ${empresa.municipio || '—'}/${empresa.uf || '—'}`,
    `Início atividade: ${empresa.dataInicioAtividade || '—'}`,
    `Anexos CNAE detectados: ${(anexosSimples || []).join(', ') || '—'}`,
    '',
    `# CNAEs CADASTRADOS`,
    cnaesTxt || '(nenhum)',
  ].join('\n');
}

module.exports = {
  enriquecerNotaFaturamento,
  enriquecerDeSpTxt,
  enriquecerDeXml,
  extrairIndiciosLocalPrestacao,
  formatarNotaParaPrompt,
  formatarNotasParaPromptIa,
  formatarEmpresaParaPromptIa,
  resumirDadosParseados,
};
