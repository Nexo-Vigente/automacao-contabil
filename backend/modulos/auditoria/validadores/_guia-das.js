/**
 * Núcleo compartilhado da guia DAS (SN e MEI) — usado por das-sn.js e das-mei.js.
 * Regras migradas 1:1 de auditoria-das-validacao.service.js → validarGuiaDas({ regime }).
 * (Não é um validador em si; os validadores das-sn/das-mei delegam aqui só variando o regime.)
 */
const {
  extrairDoNomeArquivo,
  extrairCompetenciaPeriodoApuracao,
  conferirCompetencia,
} = require('../lib/competencia');
const { normalizarCnpj, extrairCnpjsDeTexto, conferirCnpj } = require('../lib/cnpj');
const {
  pareceGuiaDas,
  pareceGuiaDasMei,
  pareceGuiaDasSn,
  parecePgdasSn,
} = require('../lib/marcadores');
const { MIN_TEXTO } = require('../leitor');
const { parseValorBr } = require('../lib/valor');

function extrairValorGuiaDas(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  const candidatos = [];
  for (const re of [
    /\bValor\s*:\s*(\d{1,3}(?:\.\d{3})*,\d{2})\b/gi,
    /\bTotais?\s+(\d{1,3}(?:\.\d{3})*,\d{2})\b/gi,
    /\bValor\s+(?:Total\s+do\s+Documento|a\s+Recolher)\s*:?\s*(\d{1,3}(?:\.\d{3})*,\d{2})\b/gi,
  ]) {
    for (const match of t.matchAll(re)) {
      const valor = parseValorBr(match[1]);
      if (valor != null) candidatos.push(valor);
    }
  }
  return candidatos.length ? Math.max(...candidatos) : null;
}

function extrairNumeroGuiaDas(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  return t.match(/\bN[uú]mero(?:\s+do\s+Documento)?\s*:?\s*([0-9][0-9.\-]{10,})/i)?.[1] || null;
}

function mensagemPdfIlegivel(regime) {
  if (regime === 'mei') {
    return 'Não foi possível ler o documento. Baixe novamente no PGMEI ou envie uma cópia nítida e completa.';
  }
  return 'Não foi possível ler o documento. Baixe novamente no Simples Nacional ou envie uma cópia nítida e completa.';
}

function mensagemTipoIncorreto(regime) {
  if (regime === 'mei') {
    return 'O PDF não parece ser guia DAS do PGMEI (MEI). Envie o comprovante gerado no portal PGMEI.';
  }
  return 'O PDF não parece ser guia DAS do Simples Nacional (PGDAS).';
}

function validar(regime, { texto, filename, empresa, competencia, metodo = 'nenhum', camadas = [] }) {
  const erros = [];
  const avisos = [];
  const extraido = { cnpj: null, competencia: null, regime };
  const t = String(texto || '');
  const cnpjEmpresa = empresa?.cnpj;
  extraido.valorTotalDocumento = extrairValorGuiaDas(t);
  extraido.numeroDocumento = extrairNumeroGuiaDas(t);

  const doNome = extrairDoNomeArquivo(filename);
  Object.assign(extraido, doNome);

  if (doNome.cnpj && cnpjEmpresa && normalizarCnpj(doNome.cnpj) !== normalizarCnpj(cnpjEmpresa)) {
    erros.push(
      `CNPJ no nome do arquivo (${doNome.cnpj}) não confere com a empresa (${normalizarCnpj(cnpjEmpresa)}).`
    );
  }

  if (metodo === 'ocr-tesseract' || metodo === 'ocr-tesseract-parcial') {
    avisos.push('Texto extraído por OCR — confira CNPJ e competência no comprovante.');
  }

  if (t.length <= MIN_TEXTO) {
    erros.push(mensagemPdfIlegivel(regime));
  }

  let compDoc = extrairCompetenciaPeriodoApuracao(t);
  let origemComp = compDoc ? 'periodo_apuracao' : null;
  if (!compDoc && doNome.competencia) {
    compDoc = doNome.competencia;
    origemComp = 'nome_arquivo';
  }
  const compOk = conferirCompetencia(competencia, compDoc, origemComp, erros);
  if (compOk) extraido.competencia = compOk;

  const cnpjsTexto = extrairCnpjsDeTexto(t);
  const cnpjOk = conferirCnpj(cnpjEmpresa, [extraido.cnpj, ...cnpjsTexto], erros, regime);
  if (cnpjOk) extraido.cnpj = cnpjOk;

  if (t.length > MIN_TEXTO) {
    if (!pareceGuiaDas(t, filename, regime)) {
      erros.push(mensagemTipoIncorreto(regime));
    } else if (regime === 'mei' && parecePgdasSn(t, filename) && !pareceGuiaDasMei(t, filename)) {
      erros.push('Este PDF é guia PGDAS (Simples Nacional), não PGMEI (MEI). Envie a guia do portal MEI.');
    } else if (regime === 'sn' && pareceGuiaDasMei(t, filename) && !pareceGuiaDasSn(t, filename)) {
      erros.push('Este PDF parece ser guia PGMEI (MEI), não PGDAS (Simples Nacional).');
    }
  }

  return {
    valido: erros.length === 0,
    erros,
    avisos,
    extraido: {
      ...extraido,
      metodoExtracao: metodo,
      camadasExtracao: camadas || [],
    },
    metodo: origemComp === 'periodo_apuracao' ? 'periodo_apuracao' : metodo,
    validadoEm: new Date().toISOString(),
  };
}

module.exports = { validar, extrairValorGuiaDas, extrairNumeroGuiaDas };
