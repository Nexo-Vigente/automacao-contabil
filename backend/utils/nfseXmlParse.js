/**
 * Parser tolerante de XML NFS-e (Nacional v1.x + ABRASF/SIGISS + Prefeitura Ubatuba/nfeubatuba).
 * Sem dependência externa — extração por tags normalizadas.
 */

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * Normaliza código de serviço para chave estável.
 * Preferência: cTribNac 6 dígitos; senão item LC 116 `NN.NN`.
 */
function normalizarCodigoServicoStorage(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const s = String(raw).trim();
  const digits = onlyDigits(s);
  const dotted = s.replace(/\s/g, '');
  if (/^\d{1,2}\.\d{2}$/.test(dotted)) {
    const [a, b] = dotted.split('.');
    return `${String(parseInt(a, 10)).padStart(2, '0')}${b}01`;
  }
  if (digits.length === 6) return digits;
  if (digits.length === 4) {
    const item = parseInt(digits.slice(0, 2), 10);
    if (item > 0 && item <= 40) return `${digits}01`;
  }
  if (digits.length === 5) {
    const d4 = digits.slice(-4);
    const item = parseInt(d4.slice(0, 2), 10);
    if (item > 0 && item <= 40) return `${d4}01`;
  }
  return s;
}

/** Remove prefixo de namespace sem corromper a tag (`ns3:DataEmissao` → `DataEmissao`). */
function stripNs(xml) {
  return String(xml || '')
    .replace(/(<\/?)([A-Za-z_][\w.-]*):/g, '$1')
    .replace(/\s+xmlns(?::\w+)?="[^"]*"/g, '');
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

function parseMoney(raw) {
  if (raw == null || raw === '') return null;
  let s = String(raw).trim().replace(/[^\d.,-]/g, '');
  if (!s) return null;
  const temPonto = s.includes('.');
  const temVirgula = s.includes(',');
  if (temPonto && temVirgula) {
    // BR "1.682,00": ponto = milhar, vírgula = decimal
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (temVirgula) {
    // só vírgula "1682,00": vírgula = decimal
    s = s.replace(',', '.');
  }
  // só ponto (ou sem separador) "1682.00": ponto JÁ é decimal (padrão XML/nacional) — não remover.
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Export proprietário mensal do portal de Jacareí (cadastro 70461). */
function isNfseExportadas70461(xmlRaw) {
  const s = stripNs(xmlRaw);
  return /<nfse\b/i.test(s)
    && /<nf\b[\s\S]*?<nr_nf\b/i.test(s)
    && /<codigoverificacao\b/i.test(s)
    && /<p_documento\b/i.test(s)
    && /<t_documento\b/i.test(s)
    && /<vl_servico\b/i.test(s);
}

function parseMoneyCentavos(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const s = String(raw).trim();
  if (!/^-?\d+$/.test(s)) return parseMoney(s);
  const n = Number(s);
  return Number.isFinite(n) ? n / 100 : null;
}

function parseDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  // AAAAMM (tag <competencia> ABRASF/portal). NÃO usar `new Date("202501")`:
  // o JS interpreta como ano 202501 → ISO "+202501-01" → Postgres
  // Evita "time zone displacement out of range" em datas municipais sem fuso válido.
  if (/^\d{6}$/.test(s)) {
    const yyyy = s.slice(0, 4);
    const mm = s.slice(4, 6);
    if (mm >= '01' && mm <= '12') return `${yyyy}-${mm}-01`;
    return null;
  }
  // Só dígitos (5/7/…) — nunca Date(); gera anos ISO estendidos.
  if (/^\d+$/.test(s)) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // BR: 20/07/2026 ou 20/7/2026 (mês/dia sem zero — comum em NFS-e municipal)
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (br) {
    const dd = String(parseInt(br[1], 10)).padStart(2, '0');
    const mm = String(parseInt(br[2], 10)).padStart(2, '0');
    if (mm >= '01' && mm <= '12' && dd >= '01' && dd <= '31') {
      return `${br[3]}-${mm}-${dd}`;
    }
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    const isoDay = dt.toISOString().slice(0, 10);
    // Rejeita anos ISO estendidos (+YYYYY-…)
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) return isoDay;
  }
  return null;
}

function competenciaFromDate(dateStr) {
  if (!dateStr || dateStr.length < 7) return null;
  // ISO year >9999 vem com "+" — não é competência fiscal.
  if (/^[+-]/.test(String(dateStr))) return null;
  const yyyy = dateStr.slice(0, 4);
  const mm = dateStr.slice(5, 7);
  if (!/^\d{4}$/.test(yyyy) || mm < '01' || mm > '12') return null;
  return yyyy + mm;
}

/**
 * Competência AAAAMM a partir do caminho da pasta (ex. `…/2026/01/…xml` → `202601`).
 * Aceita `2026/1`, `2026-01`, `202601`.
 * Pasta só com mês (`02/nota.xml`, `02_NFSE_…`) usa `opts.anoHint` (e opcional `mesHint`).
 * @param {string} arquivo
 * @param {{ anoHint?: string|number, mesHint?: string|number }} [opts]
 */
function competenciaFromArquivoPath(arquivo, opts = {}) {
  const s = String(arquivo || '').replace(/\\/g, '/');
  const m1 = s.match(/(?:^|\/)(20\d{2})\/(\d{1,2})(?:\/|$)/);
  if (m1) {
    const mm = String(parseInt(m1[2], 10)).padStart(2, '0');
    if (mm >= '01' && mm <= '12') return `${m1[1]}${mm}`;
  }
  const m2 = s.match(/(?:^|\/)(20\d{2})-(\d{2})(?:\/|$)/);
  if (m2 && m2[2] >= '01' && m2[2] <= '12') return `${m2[1]}${m2[2]}`;
  const m3 = s.match(/(?:^|\/)(20\d{2})(0[1-9]|1[0-2])(?:\/|$)/);
  if (m3) return `${m3[1]}${m3[2]}`;
  // Portal/ZIP costuma nomear a pasta com texto + MM-AAAA (ex. "NFSE TOMADOR 01-2026").
  // Exige delimitadores e segmento de path para não confundir nº de nota/chave com competência.
  for (const segmento of s.split('/')) {
    const m4 = segmento.match(/(?:^|[^0-9])(0[1-9]|1[0-2])-(20\d{2})(?:$|[^0-9])/);
    if (m4) return `${m4[2]}${m4[1]}`;
  }

  const anoHint = String(opts.anoHint || '').replace(/\D/g, '').slice(0, 4);
  if (anoHint.length === 4 && /^20\d{2}$/.test(anoHint)) {
    const mFolder = s.match(/(?:^|\/)(0?[1-9]|1[0-2])(?:\/|$)/);
    if (mFolder) {
      const mm = String(parseInt(mFolder[1], 10)).padStart(2, '0');
      return `${anoHint}${mm}`;
    }
    const base = s.split('/').filter(Boolean).pop() || '';
    const mPref = base.match(/^(0?[1-9]|1[0-2])[_-]/);
    if (mPref) {
      const mm = String(parseInt(mPref[1], 10)).padStart(2, '0');
      return `${anoHint}${mm}`;
    }
    const mesRaw = String(opts.mesHint || '').replace(/\D/g, '');
    if (mesRaw) {
      const mm = String(parseInt(mesRaw, 10)).padStart(2, '0');
      if (mm >= '01' && mm <= '12') return `${anoHint}${mm}`;
    }
  }
  return null;
}

function dataEmissaoFromCompetencia(comp) {
  const c = String(comp || '').replace(/\D/g, '');
  if (c.length !== 6) return null;
  return `${c.slice(0, 4)}-${c.slice(4, 6)}-01`;
}

/** Export municipal em lote: <NOTAS_FISCAIS><NOTA_FISCAL> (Campo Grande/MS). */
function isNfseNotasFiscaisMunicipal(xmlRaw) {
  const xml = stripNs(xmlRaw);
  return /<NOTAS_FISCAIS\b/i.test(xml)
    && /<NOTA_FISCAL\b/i.test(xml)
    && /<NUM_NOTA\b/i.test(xml)
    && /<VALOR_SERVICO\b/i.test(xml);
}

function competenciaMesAno(raw) {
  const m = String(raw || '').trim().match(/^(0?[1-9]|1[0-2])\/(\d{4})$/);
  if (!m) return null;
  return `${m[2]}${String(parseInt(m[1], 10)).padStart(2, '0')}`;
}

function situacaoNotasFiscaisMunicipal(raw) {
  const original = String(raw || '').trim();
  const normalizada = original
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (normalizada === 'normal' || normalizada === 'ativa') return 'ativa';
  if (normalizada === 'cancelada' || normalizada === 'substituida') return 'cancelada';
  throw new Error(`NFS-e municipal com situação desconhecida (${original || 'vazia'}).`);
}

function parseNfseNotasFiscaisMunicipal(xmlRaw) {
  const xml = stripNs(xmlRaw);
  const numero = tagValue(xml, 'NUM_NOTA');
  const codigoVerificacao = tagValue(xml, 'CODIGO_VERIFICACAO');
  const idNota = tagValue(xml, 'ID_NOTA_FISCAL');
  const dataEmissao = parseDate(tagValue(xml, 'DATA_HORA_EMISSAO'));
  const competencia = competenciaMesAno(tagValue(xml, 'MES_COMPETENCIA'))
    || competenciaFromDate(dataEmissao);
  const valorServicoRaw = tagValue(xml, 'VALOR_SERVICO');
  const valorServico = parseMoney(valorServicoRaw);
  const prestadorDoc = onlyDigits(tagValue(xml, 'PRESTADOR_CPF_CNPJ')) || null;
  const tomadorDoc = onlyDigits(tagValue(xml, 'TOMADOR_CPF_CNPJ')) || null;
  const statusOriginal = tagValue(xml, 'SITUACAO_NF');

  if (!numero) throw new Error('NFS-e municipal sem número da nota.');
  if (!codigoVerificacao && !idNota) {
    throw new Error('NFS-e municipal sem código de verificação ou identificador.');
  }
  if (!dataEmissao || !competencia) throw new Error('NFS-e municipal sem data ou competência utilizável.');
  if (valorServico == null || valorServico < 0) throw new Error('NFS-e municipal sem valor utilizável.');
  if (!prestadorDoc || !tomadorDoc) throw new Error('NFS-e municipal sem prestador ou tomador.');

  const dataCompetencia = `${competencia.slice(0, 4)}-${competencia.slice(4, 6)}-01`;
  const chaveAcesso = codigoVerificacao
    ? `${numero}|${codigoVerificacao}`.toUpperCase()
    : `${numero}|ID:${idNota}`.toUpperCase();
  const valorIssRetido = parseMoney(tagValue(xml, 'VALOR_ISS_RET'));

  return {
    numero_nfse: numero,
    chave_acesso: chaveAcesso,
    situacao: situacaoNotasFiscaisMunicipal(statusOriginal),
    status_original: statusOriginal,
    data_emissao: dataEmissao,
    data_competencia: dataCompetencia,
    competencia,
    tomador_doc: tomadorDoc,
    tomador_nome: tagValue(xml, 'TOMADOR_RAZAO_SOCIAL'),
    prestador_doc: prestadorDoc,
    prestador_nome: tagValue(xml, 'PRESTADOR_RAZAO_SOCIAL'),
    descricao_servico: tagValue(xml, ['DESCRICAO_NOTA', 'DESCRICAO_SERVICO']) || '',
    valor_servico: valorServico,
    valor_iss: parseMoney(tagValue(xml, 'VALOR_ISS')),
    valor_liquido: parseMoney(tagValue(xml, 'VALOR_NOTA')),
    aliquota_iss: parseMoney(tagValue(xml, 'ALIQUOTA')),
    iss_retido: valorIssRetido != null ? valorIssRetido > 0 : null,
    codigo_servico: normalizarCodigoServicoStorage(tagValue(xml, 'COS_SERVICO')),
    dados_parseados: {
      layoutDetectado: 'campo_grande_notas_fiscais',
      codigoVerificacao: codigoVerificacao || null,
      idNotaFiscal: idNota || null,
      statusOriginal,
      issRetido: valorIssRetido != null ? valorIssRetido > 0 : false,
      razaoPrestador: tagValue(xml, 'PRESTADOR_RAZAO_SOCIAL'),
      cnpjPrestador: prestadorDoc,
      imPrestador: tagValue(xml, 'PRESTADOR_INSCRICAO_MUNICIPAL'),
      tomadorLogradouro: tagValue(xml, 'TOMADOR_LOGRADOURO'),
      tomadorComplemento: tagValue(xml, 'TOMADOR_COMPLEMENTO'),
      tomadorBairro: tagValue(xml, 'TOMADOR_BAIRRO'),
      tomadorMunicipio: tagValue(xml, 'TOMADOR_CIDADE'),
      tomadorUf: tagValue(xml, 'TOMADOR_UF'),
      tomadorCep: onlyDigits(tagValue(xml, 'TOMADOR_CEP')) || null,
      prestadorLogradouro: tagValue(xml, 'PRESTADOR_LOGRADOURO'),
      prestadorComplemento: tagValue(xml, 'PRESTADOR_COMPLEMENTO'),
      prestadorBairro: tagValue(xml, 'PRESTADOR_BAIRRO'),
      prestadorMunicipio: tagValue(xml, 'PRESTADOR_CIDADE'),
      prestadorUf: tagValue(xml, 'PRESTADOR_UF'),
      prestadorCep: onlyDigits(tagValue(xml, 'PRESTADOR_CEP')) || null,
    },
  };
}

/** Extrai tomador sem confundir com prestador/emissor (SIGISS, ABRASF, nacional). */
function parseEnderecoBloco(bloco) {
  if (!bloco) return {};
  const municipio =
    tagValue(bloco, [
      'xMun',
      'Municipio',
      'NomeMunicipio',
      'Cidade',
      'cidade',
      'NomeCidade',
      'DescricaoMunicipio',
      'MunicipioIncidencia',
    ]) || null;
  const uf =
    tagValue(bloco, ['UF', 'Uf', 'SiglaUF', 'Estado']) ||
    tagValue(bloco, ['CodigoPais'])?.slice(0, 2) ||
    null;
  const cep = onlyDigits(tagValue(bloco, ['CEP', 'Cep', 'xCep'])) || null;
  const logradouro = tagValue(bloco, ['Endereco', 'xLgr', 'Logradouro', 'Rua', 'xEndereco']) || null;
  const complemento = tagValue(bloco, ['Complemento', 'xCpl']) || null;
  const bairro = tagValue(bloco, ['Bairro', 'xBairro']) || null;
  return { logradouro, complemento, bairro, municipio, uf, cep };
}

function parseTomador(xml) {
  // ABRASF / portal municipal — <Tomador> ou <TomadorServico>
  const blocoAbrasf =
    xml.match(/<TomadorServico[\s\S]*?<\/TomadorServico>/i)?.[0]
    || xml.match(/<Tomador[\s\S]*?<\/Tomador>/i)?.[0]
    || '';
  if (blocoAbrasf) {
    const endBloco =
      blocoAbrasf.match(/<Endereco[\s\S]*?<\/Endereco>/i)?.[0] ||
      blocoAbrasf.match(/<EnderecoTomador[\s\S]*?<\/EnderecoTomador>/i)?.[0] ||
      blocoAbrasf;
    const nome = tagValue(blocoAbrasf, ['RazaoSocial', 'xNome', 'Nome', 'NomeRazaoSocialTomador']);
    const doc =
      onlyDigits(tagValue(blocoAbrasf, ['Cnpj', 'CpfCnpj', 'CNPJ', 'CPF', 'Cpf', 'documento'])) || null;
    if (nome || doc) return { nome, doc, ...parseEnderecoBloco(endBloco) };
  }

  // Ubatuba (nfeubatuba) — <DadosTomador>
  const blocoUbatuba = xml.match(/<DadosTomador[\s\S]*?<\/DadosTomador>/i)?.[0] || '';
  if (blocoUbatuba) {
    const nome = tagValue(blocoUbatuba, ['razaoSocial', 'RazaoSocial', 'Nome']);
    const doc = onlyDigits(tagValue(blocoUbatuba, ['documento', 'CNPJ', 'CPF', 'Cnpj', 'Cpf'])) || null;
    if (nome || doc) return { nome, doc, ...parseEnderecoBloco(blocoUbatuba) };
  }

  // SIGISS municipal / meumunicipio — tags *Tomador
  const nomeSigiss = tagValue(xml, [
    'RazaoSocialTomador',
    'NomeTomador',
    'NomeRazaoSocialTomador',
    'xNomeTomador',
  ]);
  const blocoDocSigiss = xml.match(/<CPFCNPJTomador[\s\S]*?<\/CPFCNPJTomador>/i)?.[0] || '';
  let docSigiss = null;
  if (blocoDocSigiss) {
    docSigiss =
      onlyDigits(tagValue(blocoDocSigiss, ['CNPJ', 'CPF', 'Cpf', 'Cnpj', 'CpfCnpj'])) || null;
  }
  if (!docSigiss) {
    docSigiss = onlyDigits(tagValue(xml, ['CPFTomador', 'CNPJTomador'])) || null;
  }
  const endSigiss =
    xml.match(/<EnderecoTomador[\s\S]*?<\/EnderecoTomador>/i)?.[0] ||
    xml.match(/<Endereco[\s\S]*?<\/Endereco>/i)?.[0] ||
    '';
  if (nomeSigiss || docSigiss) {
    return { nome: nomeSigiss, doc: docSigiss, ...parseEnderecoBloco(endSigiss) };
  }

  // NFS-e nacional — bloco toma / dadosTomador
  const blocoNacional =
    xml.match(/<toma[\s\S]*?<\/toma>/i)?.[0] ||
    xml.match(/<dadosTomador[\s\S]*?<\/dadosTomador>/i)?.[0] ||
    '';
  if (blocoNacional) {
    const nome = tagValue(blocoNacional, ['xNome', 'RazaoSocial', 'nome']);
    const doc =
      onlyDigits(tagValue(blocoNacional, ['CNPJ', 'CPF', 'Cpf', 'Cnpj'])) || null;
    if (nome || doc) return { nome, doc, ...parseEnderecoBloco(blocoNacional) };
  }

  return { nome: null, doc: null };
}

/**
 * Parte lote ABRASF/portal (várias NFS-e no mesmo XML) em blocos parseáveis.
 * Prefere InfNfse; senão Nfse municipal; senão CompNfse; senão NotaFiscal.
 * @param {string} xmlRaw
 * @returns {string[]}
 */
function extrairBlocosNfse(xmlRaw) {
  const xml = stripNs(xmlRaw);
  const pick = (tag) => {
    const out = [];
    const re = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'gi');
    let m;
    while ((m = re.exec(xml))) out.push(m[0]);
    return out;
  };
  let blocos = pick('InfNfse');
  if (!blocos.length && isNfseNotasFiscaisMunicipal(xml)) blocos = pick('NOTA_FISCAL');
  if (!blocos.length && isNfseExportadas70461(xml)) blocos = pick('nf');
  if (!blocos.length) blocos = pick('Nfse');
  if (!blocos.length) blocos = pick('CompNfse');
  // Ubatuba / nfeubatuba: 1 arquivo Comp.AAAA_M.xml = N <NotaFiscal>
  if (!blocos.length) blocos = pick('NotaFiscal');
  // O filtro tem que aceitar TODA tag de valor que o parser lê — senão um lote
  // com layouts mistos perde as notas que usam a tag "de fora da lista".
  const comValor = blocos.filter(
    (b) => /<(ValorServicos|vServ|vBC|ValorTotalServicos|vTotNF|vLiq|valorServico|ValorServico)\b/i.test(b),
  );
  if (comValor.length) return comValor;
  if (blocos.length) return blocos;
  return [xml];
}

/**
 * @param {string} xmlRaw
 * @returns {{ parsed: object, xml: string }[]}
 */
function parseNfseXmlMany(xmlRaw, opts = {}) {
  if (isNfseNotasFiscaisMunicipal(xmlRaw)) {
    return extrairBlocosNfse(xmlRaw).map((bloco) => {
      try {
        return { parsed: parseNfseNotasFiscaisMunicipal(bloco), xml: bloco };
      } catch (err) {
        return {
          parsed: {
            numero_nfse: tagValue(bloco, 'NUM_NOTA'),
            chave_acesso: null,
            prestador_doc: onlyDigits(tagValue(bloco, 'PRESTADOR_CPF_CNPJ')) || null,
            tomador_doc: onlyDigits(tagValue(bloco, 'TOMADOR_CPF_CNPJ')) || null,
            _erroParse: err.message || 'Documento inválido no lote municipal.',
            dados_parseados: { layoutDetectado: 'campo_grande_notas_fiscais' },
          },
          xml: bloco,
        };
      }
    });
  }

  if (isNfseExportadas70461(xmlRaw)) {
    return extrairBlocosNfse(xmlRaw).map((bloco) => {
      try {
        return { parsed: parseNfseExportadas70461(bloco), xml: bloco };
      } catch (err) {
        return {
          parsed: {
            numero_nfse: tagValue(bloco, 'nr_nf'),
            chave_acesso: null,
            prestador_doc: onlyDigits(tagValue(bloco, 'p_documento')) || null,
            tomador_doc: onlyDigits(tagValue(bloco, 't_documento')) || null,
            _erroParse: err.message || 'Documento inválido no lote Exportadas-70461.',
            dados_parseados: { layoutDetectado: 'nfse_exportadas_70461' },
          },
          xml: bloco,
        };
      }
    });
  }

  // Alguns portais ABRASF retornam o cancelamento como irmão de <Nfse>,
  // dentro de <CompNfse>. Extrair somente <InfNfse> perde esse estado e
  // transforma documento cancelado em receita ativa.
  const xmlSemNs = stripNs(xmlRaw);
  const comps = [];
  const reComp = /<CompNfse\b[\s\S]*?<\/CompNfse>/gi;
  let matchComp;
  while ((matchComp = reComp.exec(xmlSemNs))) comps.push(matchComp[0]);
  const qtdInfNfse = (xmlSemNs.match(/<InfNfse\b/gi) || []).length;
  // Há também provedores que usam um único CompNfse como envelope de dezenas
  // de InfNfse. Neles mantemos a extração unitária histórica.
  if (comps.length && comps.length === qtdInfNfse) {
    return comps.map((bloco) => {
      const parsed = parseNfseXml(bloco, opts);
      // ABRASF 1.x (ex.: Betha) traz o bloco em toda nota; Sucesso=false = não cancelada.
      const temCanc = /<NfseCancelamento\b/i.test(bloco);
      const blocoCanc = (bloco.match(/<NfseCancelamento\b[\s\S]*?<\/NfseCancelamento>/i) || [''])[0];
      const sucessoCanc = String((blocoCanc.match(/<Sucesso>\s*([^<]*)/i) || [])[1] || '').trim().toLowerCase();
      if (temCanc && sucessoCanc !== 'false' && sucessoCanc !== '0') {
        parsed.situacao = 'cancelada';
        parsed.status_original = 'NfseCancelamento';
        parsed.dados_parseados = {
          ...(parsed.dados_parseados || {}),
          statusOriginal: 'NfseCancelamento',
        };
      }
      return { parsed, xml: bloco };
    });
  }

  return extrairBlocosNfse(xmlRaw).map((bloco) => ({
    parsed: parseNfseXml(bloco, opts),
    xml: bloco,
  }));
}

function parseNfseExportadas70461(xmlRaw) {
  const xml = stripNs(xmlRaw);
  const numero = tagValue(xml, 'nr_nf');
  const codigo = tagValue(xml, 'codigoverificacao');
  const dataEmissao = parseDate(tagValue(xml, 'dt_emissao'));
  const dataPrestacao = parseDate(tagValue(xml, 'dt_prestacao')) || dataEmissao;
  const valorRaw = tagValue(xml, 'vl_servico');
  const valorServico = parseMoneyCentavos(valorRaw);
  const prestadorDoc = onlyDigits(tagValue(xml, 'p_documento')) || null;
  const tomadorDoc = onlyDigits(tagValue(xml, 't_documento')) || null;
  if (!numero || !codigo) throw new Error('NFS-e Exportadas-70461 sem número ou código de verificação.');
  if (!dataEmissao || !dataPrestacao) throw new Error('NFS-e Exportadas-70461 sem data utilizável.');
  if (valorServico == null || valorServico < 0) throw new Error('NFS-e Exportadas-70461 sem valor utilizável.');
  if (!prestadorDoc || !tomadorDoc) throw new Error('NFS-e Exportadas-70461 sem prestador ou tomador.');

  const statusRaw = String(tagValue(xml, 'id_nf_st') || '').trim();
  if (!['0', '1', '2'].includes(statusRaw)) {
    throw new Error(`NFS-e Exportadas-70461 com situação desconhecida (${statusRaw || '—'}).`);
  }
  // O portal usa 2 para cancelada; 0/1 aparecem como documentos vigentes no export.
  const situacao = statusRaw === '2' ? 'cancelada' : 'ativa';
  const competencia = competenciaFromDate(dataPrestacao);
  return {
    numero_nfse: numero,
    chave_acesso: `${numero}|${codigo}`.toUpperCase(),
    situacao,
    status_original: statusRaw,
    data_emissao: dataEmissao,
    data_competencia: dataPrestacao,
    competencia,
    tomador_doc: tomadorDoc,
    tomador_nome: tagValue(xml, 't_razao_social'),
    prestador_doc: prestadorDoc,
    prestador_nome: tagValue(xml, 'p_razao_social'),
    descricao_servico: tagValue(xml, 'discriminacao') || '',
    valor_servico: valorServico,
    valor_iss: parseMoneyCentavos(tagValue(xml, 'vl_iss')),
    valor_liquido: Math.max(0, valorServico
      - (parseMoneyCentavos(tagValue(xml, 'vl_desc_incondicionado')) || 0)
      - (parseMoneyCentavos(tagValue(xml, 'vl_desc_condicionado')) || 0)),
    aliquota_iss: (() => {
      const n = parseMoneyCentavos(tagValue(xml, 'aliquota'));
      return n;
    })(),
    iss_retido: null,
    codigo_servico: normalizarCodigoServicoStorage(tagValue(xml, 'cd_lista_servico')),
    dados_parseados: {
      layoutDetectado: 'nfse_exportadas_70461',
      codigoVerificacao: codigo,
      statusOriginal: statusRaw,
      indicador: tagValue(xml, 'indicador'),
      cnae: tagValue(xml, 'cd_cnae'),
      valorBrutoCentavos: Number(valorRaw),
    },
  };
}

/**
 * @param {string} xmlRaw
 * @param {{ competenciaPasta?: string, arquivo?: string }} [opts]
 */
function parseNfseXml(xmlRaw, opts = {}) {
  if (!xmlRaw || typeof xmlRaw !== 'string') {
    throw new Error('XML vazio ou inválido.');
  }
  const xml = stripNs(xmlRaw);

  const blocoChave = xml.match(/<ChaveNFe[\s\S]*?<\/ChaveNFe>/i)?.[0] || '';
  const blocoId =
    xml.match(/<IdentificacaoNfse[\s\S]*?<\/IdentificacaoNfse>/i)?.[0] || '';
  // ABRASF (tags minúsculas do portal, ex. Jacareí): InfNfse com <numero> no cabeçalho.
  const blocoInf =
    xml.match(/<InfNfse\b[\s\S]*?<\/InfNfse>/i)?.[0]
    || xml.match(/<infNFSe\b[\s\S]*?<\/infNFSe>/i)?.[0]
    || '';
  // Só o cabeçalho — <Numero> do Endereco NÃO é o da NFS-e.
  const cabecaInf = (blocoInf.split(/<Endereco[\s>]/i)[0] || blocoInf);

  // Padrão NACIONAL: a chave (50 dígitos) fica no atributo Id="NFS<chave>" do <infNFSe>.
  const chaveIdAttr = (xml.match(/<infNFSe\s+[^>]*Id="NFS([0-9A-Za-z]+)"/i) || [])[1] || null;
  const chave =
    chaveIdAttr ||
    tagValue(xml, ['chNFSe', 'ChaveAcesso', 'chaveAcesso']) || null;
  let chaveLimpa =
    chave && chave.length >= 40 ? onlyDigits(chave).slice(0, 50) : onlyDigits(chave) || null;

  // Numero do endereço (Endereco/Numero) NÃO é o número da NFS-e — prioriza IdentificacaoNfse / cabeçalho InfNfse.
  const numero =
    tagValue(blocoId, ['Numero', 'NumeroNfse']) ||
    tagValue(cabecaInf, ['Numero', 'NumeroNfse']) ||
    tagValue(blocoChave, ['NumeroNFe']) ||
    tagValue(xml, ['nNFSe', 'nDFSe', 'NumeroNfse', 'nNFS', 'numeroNota', 'NumeroNota']) ||
    null;
  const codigoVerificacao =
    tagValue(blocoId, ['CodigoVerificacao']) ||
    tagValue(cabecaInf, ['CodigoVerificacao']) ||
    tagValue(blocoChave, ['CodigoVerificacao']) ||
    tagValue(xml, ['codigoAutenticacao', 'CodigoAutenticacao', 'CodigoVerificacao']) ||
    null;

  if (!chaveLimpa || chaveLimpa.length < 10) {
    if (numero && codigoVerificacao) {
      chaveLimpa = `${numero}|${codigoVerificacao}`.toUpperCase();
    }
  }

  const situacaoRaw =
    tagValue(blocoId, ['StatusNfse', 'Status']) ||
    tagValue(xml, ['StatusNFe', 'StatusNfse', 'Status', 'situacao', 'cSitNfse', 'notacancelada']) ||
    '';
  // ABRASF StatusNfse: 1=Normal, 2=Cancelada · Ubatuba notacancelada: 0=ativa, 1=cancelada
  const situacao =
    /cancel/i.test(situacaoRaw)
    || String(situacaoRaw).trim() === '2'
    || (xml.includes('notacancelada') && String(situacaoRaw).trim() === '1')
      ? 'cancelada'
      : 'ativa';

  const dataEmissao = parseDate(
    tagValue(blocoChave, ['DataEmissaoNFe', 'DataEmissao'])
    || tagValue(cabecaInf, ['DataEmissao', 'dataemissao'])
    || tagValue(xml, [
      'dhProc',
      'dhEmi',
      'DataEmissao',
      'DataEmissaoNfse',
      'DataEmissaoNFe',
      'dataEmissao',
    ])
  );

  // Competência: tag AAAAMM (parseDate → yyyy-mm-01) ou data de emissão.
  // NÃO usar <Competencia> como data de emissão.
  const dataCompetencia =
    parseDate(tagValue(cabecaInf, ['Competencia', 'competencia']))
    || parseDate(tagValue(blocoChave, ['Competencia', 'DataCompetencia']))
    || parseDate(tagValue(xml, ['dCompet', 'DataCompetencia', 'Competencia']))
    || dataEmissao;

  const valorServicoRaw = tagValue(xml, [
    'vServ',
    'ValorServicos',
    'vBC',
    'ValorTotalServicos',
    'vTotNF',
    'vLiq',
    'valorServico',
    'ValorServico',
  ]);
  const valorServico = parseMoney(valorServicoRaw) ?? 0;

  const valorIss = parseMoney(tagValue(xml, ['vISS', 'ValorIss', 'vISSQN', 'ValorISS', 'valorIss']));
  const valorLiquido = parseMoney(tagValue(xml, [
    'ValorLiquidoNfse', 'ValorLiquido', 'vLiq', 'valorLiquidoNota', 'ValorLiquidoNota',
  ]));
  const aliquotaIss = parseMoney(tagValue(xml, [
    'pAliq', 'Aliquota', 'AliquotaISS', 'pAliqAplic', 'aliquota',
  ]));

  const blocoDetServ =
    xml.match(/<DetalhesServico[\s\S]*?<\/DetalhesServico>/i)?.[0] || '';
  const descricao =
    tagValue(blocoDetServ, ['descricao', 'Descricao'])
    || tagValue(xml, ['Discriminacao', 'xDescServ', 'Descricao', 'xTribNac', 'descricao'])
    || '';

  const codigoServicoRaw =
    tagValue(xml, [
      'cTribNac',
      'ItemListaServico',
      'CodigoServico',
      'CodigoTributacaoMunicipio',
    ])
    || tagValue(blocoDetServ, ['codigo', 'Codigo'])
    || null;
  const codigoServico = normalizarCodigoServicoStorage(codigoServicoRaw);

  const { nome: tomadorNome, doc: tomadorDoc, logradouro: tomadorLogradouro, complemento: tomadorComplemento, bairro: tomadorBairro, municipio: tomadorMunicipio, uf: tomadorUf, cep: tomadorCep } = parseTomador(xml);

  const blocoPrestador =
    xml.match(/<PrestadorServico[\s\S]*?<\/PrestadorServico>/i)?.[0] ||
    xml.match(/<DadosPrestador[\s\S]*?<\/DadosPrestador>/i)?.[0] ||
    xml.match(/<Prestador[\s\S]*?<\/Prestador>/i)?.[0] ||
    xml.match(/<prest[\s\S]*?<\/prest>/i)?.[0] ||
    xml.match(/<emit[\s\S]*?<\/emit>/i)?.[0] ||
    '';
  const blocoDocPrest =
    xml.match(/<CPFCNPJPrestador[\s\S]*?<\/CPFCNPJPrestador>/i)?.[0] || '';
  const prestadorEnd = parseEnderecoBloco(blocoPrestador);
  const blocoEmit = xml.match(/<emit\b[\s\S]*?<\/emit>/i)?.[0] || '';
  const prestadorRazao =
    tagValue(blocoPrestador, ['RazaoSocial', 'xNome', 'Nome', 'RazaoSocialPrestador', 'razaoSocial']) ||
    tagValue(blocoEmit, ['xNome', 'RazaoSocial', 'Nome']) ||
    tagValue(xml, ['RazaoSocialPrestador', 'xNomePrestador']);
  let prestadorCnpj =
    onlyDigits(tagValue(blocoPrestador, ['Cnpj', 'CNPJ', 'CpfCnpj', 'documento'])) ||
    onlyDigits(tagValue(xml, ['CNPJPrestador', 'CnpjPrestador']));
  if (!prestadorCnpj && blocoDocPrest) {
    prestadorCnpj =
      onlyDigits(tagValue(blocoDocPrest, ['CNPJ', 'CPF', 'Cnpj', 'Cpf', 'CpfCnpj'])) || null;
  }
  // ABRASF 2.04 pode separar nome/endereço em <PrestadorServico> e a identidade
  // fiscal em <DeclaracaoPrestacaoServico>...<Prestador><CpfCnpj>.
  if (!prestadorCnpj) {
    const blocosPrestador = xml.match(/<Prestador\b[\s\S]*?<\/Prestador>/gi) || [];
    for (const bloco of blocosPrestador) {
      const doc = onlyDigits(tagValue(bloco, ['Cnpj', 'CNPJ', 'Cpf', 'CPF', 'CpfCnpj', 'documento']));
      if (doc.length >= 11) {
        prestadorCnpj = doc;
        break;
      }
    }
  }
  const prestadorIm =
    tagValue(blocoPrestador, ['InscricaoMunicipal', 'IM', 'im'])
    || tagValue(xml, ['InscricaoMunicipal', 'InscricaoPrestador']);

  // ABRASF/genérico: IssRetido 1=Sim (retido), 2=Não. Ubatuba issretido: 0/1.
  const issRetidoAbrasf = tagValue(xml, ['IssRetido', 'issRetido', 'RetencaoIss', 'issretido']);
  // NFS-e Nacional: tpRetISSQN 1=Não retido, 2=Retido pelo tomador, 3=Retido pelo intermediário.
  const tpRetIssqn = tagValue(xml, ['tpRetISSQN']);
  let issRetido = null;
  if (issRetidoAbrasf != null) {
    issRetido = /^(1|s|sim|true|yes)$/i.test(String(issRetidoAbrasf).trim());
  } else if (tpRetIssqn != null) {
    const n = parseInt(String(tpRetIssqn).trim(), 10);
    issRetido = n === 2 || n === 3;
  }

  let competencia = competenciaFromDate(dataCompetencia || dataEmissao);
  let dataEmissaoFinal = dataEmissao;
  let dataCompetenciaFinal = dataCompetencia;
  let dataInferidaPasta = false;

  if (!competencia) {
    const compPasta = String(opts.competenciaPasta || '').replace(/\D/g, '').slice(0, 6)
      || competenciaFromArquivoPath(opts.arquivo, {
        anoHint: opts.anoHint,
        mesHint: opts.mesHint,
      });
    if (compPasta && compPasta.length === 6) {
      competencia = compPasta;
      dataEmissaoFinal = dataEmissaoFromCompetencia(compPasta);
      dataCompetenciaFinal = dataEmissaoFinal;
      dataInferidaPasta = true;
    } else {
      const dataEmissaoRaw = tagValue(blocoChave, ['DataEmissaoNFe', 'DataEmissao'])
        || tagValue(xml, ['DataEmissaoNFe', 'DataEmissao', 'dhEmi']);
      if (dataEmissaoRaw === '' || dataEmissaoRaw == null) {
        throw new Error(
          'XML sem data de emissão (campo vazio). Export incompleto do portal — não dá para importar.'
        );
      }
      throw new Error(
        'Não foi possível identificar a competência (data) no XML. '
        + 'Esperado: DataEmissaoNFe, Competencia, dhEmi ou DataEmissao.'
      );
    }
  }
  // Valor 0,00 EXPLÍCITO é nota válida (ISS retido no tomador, nota zerada) —
  // espelha a NF-e com vNF=0.00. Erro é a tag ausente/vazia: nesse caso o
  // arquivo não é nota (protocolo de lote, planilha, export quebrado).
  if (valorServicoRaw == null) {
    throw new Error('Não foi possível identificar o valor do serviço no XML.');
  }
  if (valorServico < 0) {
    throw new Error(`Valor de serviço inválido no XML (${valorServico}).`);
  }

  const layoutDetectado = /nfeubatuba|NotaFiscal[\s\S]*valorServico/i.test(xml)
    || (/<NotaFiscal\b/i.test(xml) && /<valorServico\b/i.test(xml))
    ? 'ubatuba'
    : xml.includes('RazaoSocialTomador')
      ? 'sigiss'
      : /ginfes\.com\.br/i.test(xml)
        ? 'ginfes'
        : /betha\.com\.br|e-nota/i.test(xml)
          ? 'betha'
          : xml.includes('infNFSe')
            ? 'nacional'
            : (xml.includes('InfNfse') || xml.includes('PrestadorServico') || xml.includes('IdentificacaoNfse') || /CompNfse/i.test(xml))
              ? 'abrasf'
              : 'generico';

  return {
    numero_nfse: numero,
    chave_acesso: chaveLimpa && chaveLimpa.length >= 3 ? chaveLimpa : null,
    situacao,
    status_original: situacaoRaw || null,
    data_emissao: dataEmissaoFinal,
    data_competencia: dataCompetenciaFinal,
    competencia,
    tomador_doc: tomadorDoc || null,
    tomador_nome: tomadorNome,
    prestador_doc: prestadorCnpj || null,
    prestador_nome: prestadorRazao || null,
    descricao_servico: descricao,
    valor_servico: valorServico,
    valor_iss: valorIss,
    valor_liquido: valorLiquido,
    aliquota_iss: aliquotaIss,
    codigo_servico: codigoServico,
    _dataInferidaPasta: dataInferidaPasta,
    dados_parseados: {
      layoutDetectado,
      statusOriginal: situacaoRaw || null,
      codigoVerificacao,
      issRetido: issRetido === true,
      dataInferidaPasta: dataInferidaPasta || undefined,
      tomadorLogradouro,
      tomadorComplemento,
      tomadorBairro,
      tomadorMunicipio,
      tomadorUf,
      tomadorCep,
      razaoPrestador: prestadorRazao,
      cnpjPrestador: prestadorCnpj,
      imPrestador: prestadorIm,
      prestadorLogradouro: prestadorEnd.logradouro || null,
      prestadorComplemento: prestadorEnd.complemento || null,
      prestadorBairro: prestadorEnd.bairro || null,
      prestadorMunicipio: prestadorEnd.municipio,
      prestadorUf: prestadorEnd.uf,
      prestadorCep: prestadorEnd.cep,
      codigoVerificacao: codigoVerificacao || null,
    },
  };
}

module.exports = {
  parseNfseXml,
  parseNfseXmlMany,
  isNfseExportadas70461,
  extrairBlocosNfse,
  stripNs,
  parseTomador,
  isNfseNotasFiscaisMunicipal,
  parseEnderecoBloco,
  competenciaFromDate,
  competenciaFromArquivoPath,
  dataEmissaoFromCompetencia,
  parseDate,
  parseMoney,
  normalizarCodigoServicoStorage,
};
