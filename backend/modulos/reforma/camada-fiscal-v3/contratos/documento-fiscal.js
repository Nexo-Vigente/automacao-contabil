'use strict';

const {
  criarItemFiscal, centavosOuNull, pontosBaseOuNull, texto,
} = require('./item-fiscal');

const TIPOS = new Set(['nfe', 'nfce', 'nfse', 'sat', 'generico']);
const SENTIDOS = new Set(['entrada', 'saida', 'indeterminado']);
const FAMILIAS = new Set(['mercadoria', 'servico', 'misto', 'indeterminado']);

function enumOu(valor, permitidos, fallback) {
  const v = texto(valor);
  return v && permitidos.has(v) ? v : fallback;
}

function parte(dados) {
  return Object.freeze({
    documento: texto(dados?.documento),
    nome: texto(dados?.nome),
    uf: texto(dados?.uf),
  });
}

function tributoIss(dados = {}) {
  const baseCalculoCentavos = dados.baseCalculoCentavos == null
    ? centavosOuNull(dados.baseCalculo) : Number(dados.baseCalculoCentavos);
  const aliquotaBp = dados.aliquotaBp == null
    ? pontosBaseOuNull(dados.aliquota) : Number(dados.aliquotaBp);
  const valorCentavos = dados.valorCentavos == null
    ? centavosOuNull(dados.valor) : Number(dados.valorCentavos);
  for (const valor of [baseCalculoCentavos, aliquotaBp, valorCentavos]) {
    if (valor != null && (!Number.isSafeInteger(valor) || valor < 0)) {
      throw new Error('CAMADA_FISCAL_V3_TRIBUTO_ISS_INVALIDO');
    }
  }
  return Object.freeze({
    baseCalculoCentavos,
    aliquotaBp,
    valorCentavos,
    retido: typeof dados.retido === 'boolean' ? dados.retido : null,
    municipioIncidencia: texto(dados.municipioIncidencia),
    codigoMunicipioIncidencia: texto(dados.codigoMunicipioIncidencia),
    fonte: texto(dados.fonte),
  });
}

function segregacaoIcmsManual(dados, valorTotalCentavos) {
  if (!dados) return null;
  const comStCentavos = Number(dados.comStCentavos);
  const normalCentavos = Number(dados.normalCentavos);
  // Ajuste de conciliação pode ser negativo (estorno). O que não pode é
  // deixar de somar exatamente o valor do documento.
  if (!Number.isInteger(comStCentavos) || !Number.isInteger(normalCentavos)) {
    throw new Error('CAMADA_FISCAL_V3_SEGREGACAO_ICMS_MANUAL_INVALIDA');
  }
  if (valorTotalCentavos == null || comStCentavos + normalCentavos !== valorTotalCentavos) {
    throw new Error('CAMADA_FISCAL_V3_SEGREGACAO_ICMS_MANUAL_NAO_CONSERVA_DOCUMENTO');
  }
  return Object.freeze({
    comStCentavos,
    normalCentavos,
    criterio: texto(dados.criterio),
    fonte: texto(dados.fonte),
    confirmadoPor: texto(dados.confirmadoPor),
    confirmadoEm: texto(dados.confirmadoEm),
  });
}

function criarDocumentoFiscal(dados = {}) {
  const id = texto(dados.id);
  if (!id) throw new Error('CAMADA_FISCAL_V3_DOCUMENTO_ID_AUSENTE');
  const competencia = String(dados.competencia == null ? '' : dados.competencia).replace(/\D/g, '');
  if (!/^\d{6}$/.test(competencia)) {
    throw new Error('CAMADA_FISCAL_V3_DOCUMENTO_COMPETENCIA_INVALIDA');
  }
  const itens = Object.freeze((dados.itens || []).map(criarItemFiscal));
  const valorTotalCentavos = dados.valorTotalCentavos == null
    ? centavosOuNull(dados.valorTotal)
    : Number(dados.valorTotalCentavos);
  if (valorTotalCentavos != null && !Number.isInteger(valorTotalCentavos)) {
    throw new Error('CAMADA_FISCAL_V3_DOCUMENTO_VALOR_INVALIDO');
  }

  return Object.freeze({
    id,
    empresaId: Number.isInteger(Number(dados.empresaId)) ? Number(dados.empresaId) : null,
    competencia,
    dataEmissao: texto(dados.dataEmissao),
    tipo: enumOu(dados.tipo, TIPOS, 'generico'),
    sentido: enumOu(dados.sentido, SENTIDOS, 'indeterminado'),
    familia: enumOu(dados.familia, FAMILIAS, 'indeterminado'),
    situacao: texto(dados.situacao),
    origem: texto(dados.origem),
    numero: texto(dados.numero),
    chaveAcesso: texto(dados.chaveAcesso),
    valorTotalCentavos,
    valorReceitaCentavos: dados.valorReceitaCentavos == null
      ? null : Number(dados.valorReceitaCentavos),
    valorBaseCreditoCentavos: dados.valorBaseCreditoCentavos == null
      ? null : Number(dados.valorBaseCreditoCentavos),
    segregacaoIcmsManual: segregacaoIcmsManual(
      dados.segregacaoIcmsManual, valorTotalCentavos
    ),
    tributos: Object.freeze({
      iss: tributoIss(dados.tributos?.iss),
    }),
    conciliacao: dados.conciliacao ? Object.freeze({ ...dados.conciliacao }) : null,
    emitente: parte(dados.emitente),
    destinatario: parte(dados.destinatario),
    itens,
    evidencia: Object.freeze({ ...(dados.evidencia || {}) }),
    pendencias: Object.freeze([...(dados.pendencias || [])]),
  });
}

module.exports = {
  criarDocumentoFiscal, segregacaoIcmsManual, tributoIss, TIPOS, SENTIDOS, FAMILIAS,
};
