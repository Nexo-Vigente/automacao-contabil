/**
 * Delegador dos validadores LP (iss/mit/efd/parcelamento/esocial).
 *
 * Estes tipos conferem VALORES da apuração (ISS, PIS/COFINS/IRPJ/CSLL, parcela) com
 * regex fiscal delicada. Para não arriscar re-transcrever ~900 linhas (risco de imposto
 * indevido), o validador de cada tipo delega à lógica JÁ PROVADA em produção
 * (lp-doc-validacao → validarDocumentoLp), escopada ao seu `tipo`. A separação por
 * arquivo + o roteador como entrada única já estão no lugar; o aprofundamento
 * do split interno é incremental e pode ser feito tipo a tipo sem risco.
 *
 * `autoBarraTipo: true` — a barragem de "documento trocado" já é feita dentro de
 * validarDocumentoLp (exigeIndicadoresTipo); o roteador não pré-barra estes tipos.
 */
const { validarDocumentoLp } = require('../../serpro/lp-doc-validacao.service');

function criar({ tipo, label, reconhece }) {
  return {
    tipo,
    label,
    autoBarraTipo: true,
    reconhece,
    validar(ctx) {
      return validarDocumentoLp({
        tipo,
        buf: ctx.buf,
        filename: ctx.filename,
        cnpjEmpresa: ctx.empresa?.cnpj,
        competencia: ctx.competencia,
        valorIssEsperado: ctx.esperado?.valorIss ?? null,
        impostosEsperados: ctx.esperado?.impostos ?? null,
        valorParcelaEsperado: ctx.esperado?.valorParcela ?? null,
        // O roteador já executou a leitura única. Reutilizar essa camada evita
        // pdf-parse/pdftotext/OCR duplicados no mesmo upload de LP.
        leitura: {
          texto: ctx.texto,
          metodo: ctx.metodo,
          camadas: ctx.camadas,
        },
      });
    },
  };
}

module.exports = { criar };
