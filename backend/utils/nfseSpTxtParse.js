/**
 * Parser — exportação TXT NFS-e emitidas (Prefeitura de São Paulo).
 * Layouts posicionados V.004 e V.007, selecionados pelo cabeçalho.
 */

const { competenciaFromDate } = require('./nfseXmlParse');

// Posições 1-based. V007 amplia IM/documento e acrescenta o bloco estendido.
// Mapa conferido com exportações municipais; não inferir layout pelo comprimento.
const LAYOUTS = {
  '004': { im: [62,69], indicador: [70,70], doc: [71,84], razao: [85,159],
    logradouro: [160,276], municipio: [277,331], ufCep: [332,386], situacao: [419,419],
    cancelamento: [420,427], valor: [448,462], servico: [478,482], aliquota: [483,486],
    iss: [487,501], retido: [517,517], tomador: [519,532], nome: [553,627],
    tomaLogradouro: [628,682], tomaComplemento: [683,737], tomaMunicipio: [738,792],
    tomaUfCep: [793,810], descricao: 1373 },
  '007': { im: [62,73], indicador: [74,74], doc: [75,92], razao: [93,167],
    logradouro: [168,290], municipio: [291,340], ufCep: [341,350], situacao: [427,427],
    cancelamento: [428,435], valor: [456,470], servico: [486,490], aliquota: [491,494],
    iss: [495,509], retido: [525,525], tomador: [527,544], nome: [569,643],
    tomaLogradouro: [644,706], tomaComplemento: [707,766], tomaMunicipio: [767,816],
    tomaUfCep: [817,826], descricao: 4939 },
};

function getLayout(version) {
  if (LAYOUTS[version]) return LAYOUTS[version];
  const err = new Error(`Layout TXT SP ${version} não suportado. Utilize V.004 ou V.007.`);
  err.code = 'SP_TXT_LAYOUT';
  throw err;
}

function sliceField(line, start, end) {
  if (!line || start < 1) return '';
  return line.slice(start - 1, end);
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function parseMoney15(raw) {
  const n = Number(onlyDigits(raw));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

function parseAliquota4(raw) {
  const n = Number(onlyDigits(raw));
  if (!Number.isFinite(n)) return null;
  return Math.round(n) / 100;
}

function parseDateYmd(raw) {
  const s = onlyDigits(raw).slice(0, 8);
  if (s.length !== 8) return null;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

function parseDateTimeYmdHms(raw) {
  const s = String(raw || '').replace(/\D/g, '');
  if (s.length < 8) return null;
  const d = parseDateYmd(s.slice(0, 8));
  return d;
}

function isCanceladaSituacao(ch) {
  const c = String(ch || '').trim().toUpperCase();
  return c === 'C' || c === 'E';
}

function buildChaveSp(im, numeroNfse, codigoVerificacao) {
  const imClean = onlyDigits(im) || String(im || '').trim();
  const num = String(numeroNfse || '').replace(/\D/g, '').replace(/^0+/, '') || numeroNfse;
  const cod = String(codigoVerificacao || '').trim();
  return `SP|${imClean}|${num}|${cod}`;
}

function detectVersaoLayout(headerLine) {
  const v = sliceField(headerLine, 2, 4);
  return v || '004';
}

function parseHeaderLine(line) {
  return {
    tipo: sliceField(line, 1, 1),
    versaoLayout: detectVersaoLayout(line),
    inscricaoMunicipal: sliceField(line, 5, 12).trim(),
    dataInicio: parseDateYmd(sliceField(line, 13, 20)),
    dataFim: parseDateYmd(sliceField(line, 21, 28)),
  };
}

function parseTrailerLine(line) {
  if (!/^9\d{67}$/.test(line.trimEnd())) throw new Error('Trailer TXT SP inválido ou truncado.');
  return {
    tipo: sliceField(line, 1, 1),
    quantidade: Number(sliceField(line, 2, 8)) || 0,
    valorServicos: parseMoney15(sliceField(line, 9, 23)),
    valorDeducoes: parseMoney15(sliceField(line, 24, 38)),
    valorIss: parseMoney15(sliceField(line, 39, 53)),
    valorCredito: parseMoney15(sliceField(line, 54, 68)),
  };
}

function parseUfCepSp(raw) {
  const chunk = String(raw || '').trim();
  const m = chunk.match(/([A-Z]{2})(\d{8})/);
  if (!m) return { uf: null, cep: null };
  return { uf: m[1], cep: m[2] };
}

/**
 * Detalhe posicionado: discriminação V004 em 1373 e V007 em 4939.
 */
function parseDetalheLine(line, versaoLayout = '004') {
  const layout = getLayout(versaoLayout);
  const field = (name) => sliceField(line, ...layout[name]);
  if (line.length < layout.descricao - 1) throw new Error('Registro TXT truncado antes da discriminação.');
  for (const name of ['valor', 'iss', 'aliquota']) {
    if (!/^\d+$/.test(field(name))) throw new Error(`Campo ${name} inválido no TXT SP ${versaoLayout}.`);
  }
  for (const name of ['doc', 'tomador']) {
    if (/[a-z]/i.test(field(name))) throw new Error('CNPJ alfanumérico ainda não suportado neste fluxo.');
  }
  const numeroRaw = sliceField(line, 2, 9);
  const numeroNfse = numeroRaw.trim() || null;
  const dataHora = sliceField(line, 10, 23);
  const codigoVerificacao = sliceField(line, 24, 31).trim();
  const imPrestador = field('im').trim().replace(/^0+(?=\d)/, '');
  const indicadorPrestador = field('indicador');
  const docPrestador = field('doc').trim();
  const razaoPrestador = field('razao').trim();
  const prestadorLogradouro = field('logradouro').trim();
  const prestadorMunicipio = field('municipio').trim();
  const prestadorUfCepRaw = field('ufCep').trim();
  const { uf: prestadorUf, cep: prestadorCep } = parseUfCepSp(prestadorUfCepRaw);
  const situacaoCh = field('situacao').trim();
  const dataCancelamento = parseDateYmd(field('cancelamento'));
  const valorServico = parseMoney15(field('valor'));
  const codigoServico = field('servico').trim();
  const aliquotaIss = parseAliquota4(field('aliquota'));
  const valorIss = parseMoney15(field('iss'));
  const issRetido = field('retido').trim().toUpperCase() === 'S';
  const tomadorDoc = field('tomador').trim();
  const tomadorNome = field('nome').trim();
  const tomadorLogradouro = field('tomaLogradouro').trim();
  const tomadorComplemento = field('tomaComplemento').trim();
  const tomadorMunicipio = field('tomaMunicipio').trim();
  const tomadorUfCepRaw = field('tomaUfCep').trim();
  const { uf: tomadorUf, cep: tomadorCep } = parseUfCepSp(tomadorUfCepRaw);

  let discriminacao = line.slice(layout.descricao - 1).trim();
  discriminacao = discriminacao.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();

  const dataEmissao = parseDateTimeYmdHms(dataHora);
  const cancelada = isCanceladaSituacao(situacaoCh);
  const competencia = dataEmissao ? competenciaFromDate(dataEmissao) : null;

  const cnpjPrestador =
    indicadorPrestador === '2'
      ? onlyDigits(docPrestador).padStart(14, '0').slice(-14)
      : null;

  return {
    numero_nfse: numeroNfse ? String(Number(numeroNfse)) : numeroRaw.trim(),
    chave_acesso: buildChaveSp(imPrestador, numeroNfse, codigoVerificacao),
    data_emissao: dataEmissao,
    data_competencia: dataEmissao,
    competencia,
    situacao: cancelada ? 'cancelada' : 'ativa',
    tomador_doc: onlyDigits(tomadorDoc) || null,
    tomador_nome: tomadorNome || null,
    descricao_servico: discriminacao || null,
    valor_servico: valorServico,
    valor_iss: valorIss,
    valor_liquido: issRetido ? valorServico - valorIss : valorServico,
    aliquota_iss: aliquotaIss,
    codigo_servico: codigoServico || null,
    dados_parseados: {
      layoutDetectado: `sp_txt_v${versaoLayout}`,
      versaoLayout,
      imPrestador,
      cnpjPrestador,
      razaoPrestador,
      prestadorLogradouro,
      prestadorMunicipio,
      prestadorUf,
      prestadorCep,
      codigoVerificacao,
      situacaoNfse: situacaoCh,
      dataCancelamento,
      issRetido,
      dataHoraEmissao: dataHora.trim(),
      tomadorLogradouro: tomadorLogradouro || null,
      tomadorComplemento: tomadorComplemento || null,
      tomadorMunicipio: tomadorMunicipio || null,
      tomadorUf: tomadorUf || null,
      tomadorCep: tomadorCep || null,
    },
  };
}

function isSpTxtExport(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return false;
  if (!lines[0].startsWith('1')) return false;
  return lines.some((l) => l.startsWith('2')) || lines.some((l) => l.startsWith('9'));
}

/**
 * @param {string} text Conteúdo do arquivo TXT exportado pela Prefeitura de SP
 * @returns {{ header, notas, trailer, linhasErro, versaoLayout }}
 */
function parseNfseSpTxtExport(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);

  if (!lines.length) {
    const err = new Error('Arquivo TXT vazio.');
    err.code = 'SP_TXT_VAZIO';
    throw err;
  }

  if (!lines[0].startsWith('1')) {
    const err = new Error('Cabeçalho inválido — esperado registro tipo 1 (Prefeitura SP).');
    err.code = 'SP_TXT_HEADER';
    throw err;
  }

  const header = parseHeaderLine(lines[0]);
  if (!/^1\d{27}$/.test(lines[0].trimEnd()) || !header.dataInicio || !header.dataFim) {
    throw new Error('Cabeçalho TXT SP inválido: confira versão, inscrição e período.');
  }
  const versaoLayout = header.versaoLayout || '004';
  getLayout(versaoLayout);
  const notas = [];
  const linhasErro = [];
  let trailer = null;

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const tipo = line.charAt(0);
    if (tipo === '2') {
      try {
        const parsed = parseDetalheLine(line, versaoLayout);
        if (!parsed.competencia) {
          linhasErro.push({ linha: i + 1, numero: parsed.numero_nfse, erro: 'Data de emissão inválida.' });
        } else {
          notas.push({ ...parsed, _linhaBruta: line, _numeroLinha: i + 1 });
        }
      } catch (err) {
        linhasErro.push({ linha: i + 1, erro: err.message });
      }
    } else if (tipo === '9') {
      if (trailer || i !== lines.length - 1) throw new Error('Trailer deve ser único e o último registro.');
      trailer = parseTrailerLine(line);
    } else {
      linhasErro.push({ linha: i + 1, erro: `Registro TXT SP desconhecido: ${tipo}.` });
    }
  }

  if (!notas.length && !linhasErro.length && !trailer) {
    const err = new Error('Nenhuma nota (registro tipo 2) nem trailer (tipo 9) encontrados no arquivo.');
    err.code = 'SP_TXT_SEM_NOTAS';
    throw err;
  }

  return { header, notas, trailer, linhasErro, versaoLayout };
}

// Totalizador pertence ao arquivo, não ao estado do banco/preview (duplicadas etc.).
function conferirTrailerSpTxt(notas, trailer) {
  if (!trailer) return ['Arquivo TXT SP sem trailer.'];
  const ativas = notas.filter((n) => n.situacao !== 'cancelada');
  const total = ativas.reduce((s, n) => s + Math.round(n.valor_servico * 100), 0);
  const erros = [];
  if (trailer.quantidade !== ativas.length) erros.push(`Trailer indica ${trailer.quantidade} nota(s) ativa(s), mas foram lidas ${ativas.length}.`);
  if (Math.round(trailer.valorServicos * 100) !== total) erros.push(`Trailer R$ ${trailer.valorServicos.toFixed(2)} ≠ soma das notas ativas R$ ${(total / 100).toFixed(2)}.`);
  return erros;
}

module.exports = {
  isSpTxtExport,
  parseNfseSpTxtExport,
  parseDetalheLine,
  buildChaveSp,
  conferirTrailerSpTxt,
};
