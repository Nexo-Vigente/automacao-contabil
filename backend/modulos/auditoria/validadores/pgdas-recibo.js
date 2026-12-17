/**
 * Validador — Recibo de Entrega do PGDAS-D (Simples Nacional).
 * Upload manual na Auditoria. Regras migradas 1:1 de
 * auditoria-das-validacao.service.js → validarPgdasDocumento({ subtipo: 'recibo' })
 * (base: competência robusta + trava recibo × declaração).
 *
 * Contrato fixo do validador:
 *   { tipo, label, reconhece(texto, filename), validar({ texto, filename, empresa, competencia, metodo, camadas }) }
 */
const {
  extrairDoNomeArquivo,
  extrairCompetenciaPeriodoApuracao,
  conferirCompetencia,
} = require('../lib/competencia');
const { extrairCnpjsDeTexto, conferirCnpj } = require('../lib/cnpj');
const { parecePgdasSn, pareceReciboPgdas } = require('../lib/marcadores');
const { MIN_TEXTO } = require('../leitor');

module.exports = {
  tipo: 'pgdas_recibo',
  label: 'Recibo de Entrega do PGDAS-D (Simples Nacional)',

  /** Só o Recibo de Entrega (marcador forte, exclusivo do recibo). */
  reconhece(texto, filename) {
    return pareceReciboPgdas(texto);
  },

  validar({ texto, filename, empresa, competencia, metodo = 'nenhum', camadas = [] }) {
    const erros = [];
    const avisos = [];
    const extraido = { cnpj: null, competencia: null, subtipo: 'recibo' };
    const t = String(texto || '');

    const doNome = extrairDoNomeArquivo(filename);
    Object.assign(extraido, doNome);

    if (metodo === 'ocr-tesseract' || metodo === 'ocr-tesseract-parcial') {
      avisos.push('Texto extraído por OCR — confira CNPJ e competência no comprovante.');
    }

    if (t.length <= MIN_TEXTO) {
      erros.push('Não foi possível ler o documento. Baixe novamente no Simples Nacional ou envie uma cópia nítida e completa.');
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
    const cnpjOk = conferirCnpj(empresa?.cnpj, [extraido.cnpj, ...cnpjsTexto], erros, 'sn');
    if (cnpjOk) extraido.cnpj = cnpjOk;

    if (t.length > MIN_TEXTO) {
      if (!parecePgdasSn(t, filename)) {
        erros.push('O PDF não parece ser documento PGDAS-D (Simples Nacional).');
      } else if (!pareceReciboPgdas(t)) {
        // Trava de tipo: recibo × declaração não podem ser trocados.
        erros.push('Este PDF não é o Recibo de Entrega do PGDAS-D — parece a declaração/extrato. Envie o recibo (tem "Recibo de Entrega" / "Número do Recibo").');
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
  },
};
