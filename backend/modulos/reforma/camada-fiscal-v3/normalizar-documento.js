'use strict';

const { criarDocumentoFiscal } = require('./contratos/documento-fiscal');
const { normalizarSentido, normalizarTipo, classificarFamilia } = require('./classificar');
const nfe = require('./adaptadores/nfe');
const nfse = require('./adaptadores/nfse');
const generico = require('./adaptadores/generico');
const { primeiro } = require('./adaptadores/comum');
const { reconciliarDocumento } = require('./financeiro/reconciliar-documento');

function adapterPara(tipo) {
  if (['nfe', 'nfce', 'sat'].includes(tipo)) return nfe;
  if (tipo === 'nfse') return nfse;
  return generico;
}

function normalizarDocumento(row = {}) {
  const dados = row.dados_parseados || {};
  const tipo = normalizarTipo(row.origem, dados);
  const sentidoDocumental = normalizarSentido(row.sentido);
  const devolucaoVendaRecebida = sentidoDocumental === 'entrada'
    && row.impacta_faturamento === true
    && Number(row.valor_receita) < 0;
  // A direção do XML continua registrada em evidencia.sentidoOriginal. Para a
  // receita, a devolução recebida é um redutor da saída e deve chegar assim ao
  // Motor V3, sem virar compra/crédito do fornecedor.
  const sentido = devolucaoVendaRecebida ? 'saida' : sentidoDocumental;
  // Na nota tomada, `valor_servico` guarda o total documental importado e
  // `valor_receita` pode carregar uma base ajustada do fluxo de faturamento.
  // Na saída ocorre o inverso: receita é a base canônica da plataforma.
  const valorTotal = sentido === 'entrada'
    ? primeiro(row.valor_servico, row.valor_receita)
    : primeiro(row.valor_receita, row.valor_servico);
  const itensBrutos = adapterPara(tipo).adaptar({ ...row, _valorFiscal: valorTotal });
  const valorTotalCentavos = valorTotal == null || valorTotal === ''
    ? null : Math.round(Number(valorTotal) * 100);
  const reconciliado = reconciliarDocumento({
    itens: itensBrutos, valorTotalCentavos, sentido, tipo,
  });
  const itens = reconciliado.itens;
  const pendencias = [];
  if (sentido === 'indeterminado') pendencias.push('sentido_indeterminado');
  if (!itens.length) pendencias.push('itens_ausentes');
  if (itens.some((item) => item.valorCentavos == null)) pendencias.push('item_sem_valor');

  return criarDocumentoFiscal({
    id: row.id,
    empresaId: row.empresa_id,
    competencia: row.competencia,
    dataEmissao: row.data_emissao,
    tipo,
    sentido,
    familia: classificarFamilia({ tipo, dados, itens, codigoServico: row.codigo_servico }),
    situacao: row.situacao,
    origem: row.origem,
    numero: row.numero_nfse,
    chaveAcesso: row.chave_acesso,
    valorTotal,
    valorReceitaCentavos: sentido === 'saida' ? valorTotalCentavos : 0,
    valorBaseCreditoCentavos: sentido === 'entrada'
      ? itens.reduce((soma, item) => soma + (
        item.naturezaOperacao?.efeitoCredito === 'inelegivel' ? 0 : (item.valorCentavos || 0)
      ), 0) : 0,
    segregacaoIcmsManual: row.origem === 'manual'
      ? dados.ajusteManualClassificacao?.segregacaoIcms : null,
    tributos: {
      iss: {
        baseCalculo: primeiro(dados.baseCalculoIss, dados.base_calculo_iss),
        aliquota: primeiro(row.aliquota_iss, dados.aliquotaIss, dados.aliquota_iss),
        valor: primeiro(row.valor_iss, dados.valorIss, dados.valor_iss),
        retido: primeiro(dados.issRetido, dados.iss_retido),
        municipioIncidencia: primeiro(
          dados.municipioIncidenciaIss, dados.municipio_incidencia_iss
        ),
        codigoMunicipioIncidencia: primeiro(
          dados.codigoMunicipioIncidenciaIss, dados.codigo_municipio_incidencia_iss,
          dados.cLocIncid
        ),
        fonte: row.valor_iss != null || row.aliquota_iss != null
          ? 'empresa_faturamento_notas' : null,
      },
    },
    conciliacao: reconciliado.conciliacao,
    emitente: {
      documento: primeiro(row.prestador_doc, dados.cnpjPrestador),
      nome: primeiro(row.prestador_nome, dados.razaoPrestador),
      uf: primeiro(dados.prestadorUf, dados.ufPrestador),
    },
    destinatario: {
      documento: row.tomador_doc,
      nome: row.tomador_nome,
      uf: primeiro(dados.tomadorUf, dados.ufTomador),
    },
    itens,
    evidencia: {
      layout: primeiro(dados.layoutDetectado, dados.layout_detectado),
      sentidoOriginal: row.sentido == null ? null : String(row.sentido),
      devolucaoVendaRecebida,
      origemRegistro: row.origem || null,
      componentesItens: row.evidencia_componentes || 'dados_parseados',
    },
    pendencias,
  });
}

module.exports = { normalizarDocumento };
