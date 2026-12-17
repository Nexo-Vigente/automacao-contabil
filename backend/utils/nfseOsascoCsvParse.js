/**
 * Parser — exportação CSV NFS-e (Prefeitura de Osasco).
 * Manual: Formato_Arquivo_Exportacao_CSV.pdf (H / D / T, separador `;`).
 * Valores monetários sem decimal (128526 = 1.285,26). Alíquota 200 = 2%.
 */

const { competenciaFromDate } = require('./nfseXmlParse');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function parseMoneyCentavos(raw) {
  const n = Number(onlyDigits(raw));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

function parseAliquotaOsasco(raw) {
  const n = Number(onlyDigits(raw));
  if (!Number.isFinite(n)) return null;
  return Math.round(n) / 100;
}

function parseDateFlex(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (br) {
    return `${br[3]}-${br[2]}-${br[1]}`;
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dig = onlyDigits(s);
  if (dig.length >= 8) {
    if (dig.length >= 8 && dig.slice(0, 4) > '1900') {
      return `${dig.slice(0, 4)}-${dig.slice(4, 6)}-${dig.slice(6, 8)}`;
    }
    return `${dig.slice(4, 8)}-${dig.slice(2, 4)}-${dig.slice(0, 2)}`;
  }
  return null;
}

function splitCsvLine(line) {
  return String(line || '').split(';').map((c) => c.trim());
}

function buildChaveOsasco(im, numero, autenticador) {
  const imClean = onlyDigits(im) || String(im || '').trim();
  const num = String(numero || '').replace(/\D/g, '').replace(/^0+/, '') || String(numero || '').trim();
  const cod = String(autenticador || '').trim();
  return `OSASCO|${imClean}|${num}|${cod}`;
}

function parseHeaderLine(line) {
  const c = splitCsvLine(line);
  if ((c[0] || '').toUpperCase() !== 'H') return null;
  return {
    tipo: 'H',
    dataGeracao: c[1] || null,
    inscricaoMunicipal: onlyDigits(c[2]) || String(c[2] || '').trim(),
    cpf: onlyDigits(c[3]) || null,
    cnpj: onlyDigits(c[4]) || null,
    dataInicio: parseDateFlex(c[5]),
    dataFim: parseDateFlex(c[6]),
    tipoNota: String(c[7] || '').trim(),
  };
}

function parseTrailerLine(line) {
  const c = splitCsvLine(line);
  if ((c[0] || '').toUpperCase() !== 'T') return null;
  return {
    tipo: 'T',
    quantidade: Number(onlyDigits(c[1])) || 0,
    valorTotal: parseMoneyCentavos(c[2]),
  };
}

/**
 * Linha D do CSV Osasco (46 campos no manual).
 * @param {string} line
 */
function parseDetalheLineOsasco(line) {
  const c = splitCsvLine(line);
  if ((c[0] || '').toUpperCase() !== 'D') {
    const err = new Error('Linha Osasco sem tipo D.');
    err.code = 'OSASCO_CSV_LINHA';
    throw err;
  }
  const numeroNfse = String(c[1] || '').trim();
  const dataEmissao = parseDateFlex(c[2]);
  const autenticador = String(c[3] || '').trim();
  const serie = String(c[4] || '').trim() || 'E';
  const imPrestador = onlyDigits(c[7]) || String(c[7] || '').trim();
  const cpfPrestador = onlyDigits(c[8]);
  const cnpjPrestador = onlyDigits(c[9]);
  const razaoPrestador = String(c[10] || '').trim();
  const situacaoCh = String(c[21] || '').trim().toUpperCase();
  const cancelada = situacaoCh === 'C';
  const valorServico = parseMoneyCentavos(c[25]);
  const codigoServico = String(c[27] || '').trim();
  const aliquotaIss = parseAliquotaOsasco(c[28]);
  const valorIss = parseMoneyCentavos(c[29]);
  const issRetido = String(c[30] || '').trim().toUpperCase() === 'S';
  const tomadorDoc = onlyDigits(c[33]) || onlyDigits(c[32]) || null;
  const tomadorNome = String(c[34] || '').trim();
  const descricao = String(c[44] || '').trim();
  const competencia = dataEmissao ? competenciaFromDate(dataEmissao) : null;

  return {
    numero_nfse: numeroNfse ? String(Number(onlyDigits(numeroNfse)) || numeroNfse) : null,
    chave_acesso: buildChaveOsasco(imPrestador, numeroNfse, autenticador),
    data_emissao: dataEmissao,
    data_competencia: dataEmissao,
    competencia,
    situacao: cancelada ? 'cancelada' : 'ativa',
    tomador_doc: tomadorDoc,
    tomador_nome: tomadorNome || null,
    prestador_doc: cnpjPrestador || cpfPrestador || null,
    prestador_nome: razaoPrestador || null,
    descricao_servico: descricao || null,
    valor_servico: valorServico,
    valor_iss: valorIss,
    valor_liquido: issRetido ? Math.max(0, valorServico - valorIss) : valorServico,
    aliquota_iss: aliquotaIss,
    codigo_servico: codigoServico || null,
    _sentido: null,
    dados_parseados: {
      layoutDetectado: 'osasco_csv',
      serie,
      autenticador,
      imPrestador,
      cnpjPrestador: cnpjPrestador || null,
      cpfPrestador: cpfPrestador || null,
      razaoPrestador: razaoPrestador || null,
      situacaoNfse: situacaoCh,
      issRetido,
      linkNota: String(c[45] || '').trim() || null,
      tomadorMunicipio: String(c[40] || '').trim() || null,
      tomadorUf: String(c[41] || '').trim() || null,
      prestadorMunicipio: String(c[16] || '').trim() || null,
      prestadorUf: String(c[17] || '').trim() || null,
    },
  };
}

function isOsascoCsvExport(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  if (!raw || raw.includes('<') && /infNFSe|InfNfse|NotaFiscal/i.test(raw)) return false;
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 1) return false;
  const hasH = lines.some((l) => /^H\s*;/i.test(l) || l.toUpperCase().startsWith('H;'));
  if (!hasH) return false;
  const hasD = lines.some((l) => /^D\s*;/i.test(l) || l.toUpperCase().startsWith('D;'));
  const hasT = lines.some((l) => /^T\s*;/i.test(l) || l.toUpperCase().startsWith('T;'));
  return hasD || hasT;
}

/**
 * @param {string} text
 * @returns {{ header, notas, trailer, linhasErro, sentidoArquivo }}
 */
function parseNfseOsascoCsvExport(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (!lines.length) {
    const err = new Error('Arquivo CSV Osasco vazio.');
    err.code = 'OSASCO_CSV_VAZIO';
    throw err;
  }

  let header = null;
  let trailer = null;
  const notas = [];
  const linhasErro = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const tipo = String(splitCsvLine(line)[0] || '').toUpperCase();
    if (tipo === 'H') {
      header = parseHeaderLine(line);
      continue;
    }
    if (tipo === 'T') {
      trailer = parseTrailerLine(line);
      continue;
    }
    if (tipo !== 'D') continue;
    try {
      const parsed = parseDetalheLineOsasco(line);
      parsed._linhaBruta = line;
      parsed._numeroLinha = i + 1;
      const tipoNota = String(header?.tipoNota || '').toLowerCase();
      if (/recebid/i.test(tipoNota)) parsed._sentido = 'tomada';
      else if (/emitid/i.test(tipoNota)) parsed._sentido = 'emitida';
      notas.push(parsed);
    } catch (err) {
      linhasErro.push({
        linha: i + 1,
        numero: splitCsvLine(line)[1] || null,
        erro: err.message || 'Linha inválida',
      });
    }
  }

  if (!header) {
    const err = new Error('CSV Osasco sem linha de cabeçalho (H).');
    err.code = 'OSASCO_CSV_SEM_HEADER';
    throw err;
  }

  return {
    header,
    notas,
    trailer,
    linhasErro,
    sentidoArquivo: /recebid/i.test(String(header.tipoNota || '')) ? 'tomada' : 'emitida',
  };
}

module.exports = {
  isOsascoCsvExport,
  parseNfseOsascoCsvExport,
  parseDetalheLineOsasco,
  parseHeaderLine,
  parseTrailerLine,
  parseMoneyCentavos,
  parseAliquotaOsasco,
  parseDateFlex,
};
