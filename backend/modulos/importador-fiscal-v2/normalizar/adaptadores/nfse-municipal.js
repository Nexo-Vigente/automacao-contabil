'use strict';

const { descendente, descendentes, texto, atributo, digitos, chaveFiscal, centavos, percentual, dataFiscal, pessoa, ausencias } = require('../xml-util');

function primeiro(no, nomes) {
  for (const nome of nomes) {
    const valor = texto(no, nome);
    if (valor !== null) return valor;
  }
  return null;
}

function pessoaMunicipal(no, prefixo) {
  const bloco = descendente(no, prefixo) || (prefixo === 'PrestadorServico' ? descendente(no, 'DadosPrestador') : descendente(no, 'DadosTomador'));
  if (bloco) {
    const base = pessoa(bloco);
    if (base.documento) return base;
    return { ...base, documento: digitos(primeiro(bloco, ['documento', 'CPFCNPJ', 'CpfCnpj'])) };
  }
  if (prefixo === 'PrestadorServico') return {
    documento: digitos(primeiro(no, ['CPFCNPJPrestador', 'CnpjPrestador', 'PRESTADOR_CPF_CNPJ'])),
    nome: primeiro(no, ['RazaoSocialPrestador', 'PRESTADOR_RAZAO_SOCIAL']),
    inscricaoMunicipal: primeiro(no, ['InscricaoPrestador', 'PRESTADOR_INSCRICAO_MUNICIPAL']),
  };
  return {
    documento: digitos(primeiro(no, ['CPFCNPJTomador', 'CnpjTomador', 'TOMADOR_CPF_CNPJ'])),
    nome: primeiro(no, ['RazaoSocialTomador', 'TOMADOR_RAZAO_SOCIAL']),
    inscricaoMunicipal: primeiro(no, ['InscricaoTomador', 'TOMADOR_INSCRICAO_MUNICIPAL']),
  };
}

/** ISSRetido (SP: SIM/NÃO · ABRASF: 1 = sim, 2 = não). Valor desconhecido fica null. */
function issRetidoMunicipal(no) {
  const original = primeiro(no, ['ISSRetido', 'IssRetido', 'RetencaoIss', 'issretido']);
  if (original === null) return null;
  const valor = String(original).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (['1', 's', 'sim', 'true'].includes(valor)) return true;
  if (['2', '0', 'n', 'nao', 'false'].includes(valor)) return false;
  return null;
}

function situacaoNotasFiscaisProprietaria(no) {
  const original = primeiro(no, ['SITUACAO_NF']);
  if (original === null) return null;
  const normalizada = String(original).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (normalizada === 'normal' || normalizada === 'ativa') return 'ativa';
  if (normalizada === 'cancelada' || normalizada === 'substituida') return 'cancelada';
  throw new Error(`SITUACAO_NFSE_MUNICIPAL_NAO_SUPORTADA:${original || 'vazia'}`);
}

function normalizarNfseMunicipal(no, contexto = {}) {
  const valor = primeiro(no, ['ValorServicos', 'ValorServico', 'valorServico', 'VALOR_SERVICO']);
  // Campos específicos da nota precisam vir antes do `Numero` genérico. Em
  // exports municipais, o primeiro <numero> pode pertencer ao endereço.
  const numero = primeiro(no, ['NumeroNFe', 'numeroNota', 'Numero', 'NUM_NOTA']);
  const chaveBruta = primeiro(no, ['ChaveAcesso', 'ChaveNFe', 'chNFSe']);
  // Alguns provedores usam `ChaveNFe` como um bloco com vários filhos. O
  // textContent desse bloco concatena número, tipo, verificação e datas; isso
  // não é uma chave fiscal e não pode virar identidade documental.
  const chave = chaveBruta && !/[\r\n\t\s]/.test(String(chaveBruta).trim())
    ? chaveFiscal(chaveBruta) : null;
  const competencia = dataFiscal(primeiro(no, ['Competencia', 'DataCompetencia', 'MES_COMPETENCIA']));
  const itensServico = descendentes(no, 'DetalhesServico');
  const servico = descendente(no, 'Servico');
  const itens = itensServico.length ? itensServico.map((item, indice) => ({
    numero: String(indice + 1), codigo: null, descricao: primeiro(item, ['descricao', 'Discriminacao']), ncm: null, cfop: null,
    codigoServico: primeiro(item, ['codigo', 'CodigoServico', 'ItemListaServico']), valorCentavos: centavos(primeiro(item, ['valorServico', 'ValorServicos'])),
  })) : [{
    numero: '1', codigo: null, descricao: primeiro(servico || no, ['Discriminacao', 'DescricaoServico', 'DESCRICAO_NOTA', 'DESCRICAO_SERVICO']), ncm: null, cfop: null,
    codigoServico: primeiro(servico || no, ['CodigoServico', 'ItemListaServico', 'CodigoTributacaoMunicipio', 'COS_SERVICO']), valorCentavos: centavos(valor),
  }];
  const statusNfse = primeiro(no, ['StatusNfse']);
  const indicadorCancelada = primeiro(no, ['notacancelada']);
  const statusGenerico = primeiro(no, ['SituacaoNFe', 'StatusNFe', 'Situacao', 'Status', 'cSitNfse']);
  const situacaoProprietaria = situacaoNotasFiscaisProprietaria(no);
  const situacaoDeclarada = contexto.situacaoDeclaradaForcada || situacaoProprietaria || (String(statusNfse || statusGenerico || '').trim() === '2'
    || String(indicadorCancelada || '').trim() === '1'
    ? 'cancelada' : (statusNfse || statusGenerico || indicadorCancelada || null));
  const documento = {
    tipo: 'nfse_municipal', modelo: null, leiaute: atributo(no, 'versao'), provedor: no.namespaceURI || null,
    identidade: { chave: chave || null, chavesAlternativas: [chave].filter(Boolean), numero, serie: primeiro(no, ['Serie', 'SERIE_PRESTACAO']), codigoVerificacao: primeiro(no, ['CodigoVerificacao', 'CODIGO_VERIFICACAO']), protocolo: primeiro(no, ['NumeroProtocolo']) },
    emitente: pessoaMunicipal(no, 'PrestadorServico'), destinatario: pessoaMunicipal(no, 'TomadorServico'),
    datas: { emissao: dataFiscal(primeiro(no, ['DataEmissao', 'DataEmissaoNFe', 'dataEmissao', 'EmissaoRPS', 'DATA_HORA_EMISSAO'])), competencia, periodoPrestacaoInicio: dataFiscal(primeiro(no, ['DataInicioCompetencia'])), periodoPrestacaoFim: dataFiscal(primeiro(no, ['DataFimCompetencia'])) },
    valores: {
      documentoCentavos: centavos(valor),
      servicosCentavos: centavos(valor),
      produtosCentavos: null,
      liquidoCentavos: centavos(primeiro(no, ['ValorLiquidoNfse', 'ValorLiquidoNFe', 'valorLiquidoNota', 'VALOR_NOTA'])),
      descontoIncondicionalCentavos: centavos(primeiro(no, [
        'DescontoIncondicionado', 'DescontoIncondicional', 'ValorDescontoIncondicionado', 'vDescIncond',
      ])),
      descontoCondicionalCentavos: centavos(primeiro(no, [
        'DescontoCondicionado', 'DescontoCondicional', 'ValorDescontoCondicionado', 'vDescCond',
      ])),
      // Mesmas etiquetas do importador legado (utils/nfseXmlParse.js): SP, ABRASF e exports municipais.
      issCentavos: centavos(primeiro(no, ['ValorISS', 'vISS', 'vISSQN', 'VALOR_ISS'])),
      aliquotaIssPercentual: percentual(primeiro(no, ['AliquotaServicos', 'Aliquota', 'AliquotaISS', 'pAliq', 'ALIQUOTA'])),
      issRetido: issRetidoMunicipal(no),
    },
    itens, situacaoDeclarada,
    referencias: [primeiro(no, ['NfseSubstituida', 'NumeroNfseSubstituida'])].filter(Boolean)
      .map((valorReferencia) => ({ tipo: 'substituicao', numero: valorReferencia })), avisos: [],
  };
  documento.ausencias = ausencias({ chave: documento.identidade.chave, numero: documento.identidade.numero, emissao: documento.datas.emissao, competencia: documento.datas.competencia, valor: documento.valores.documentoCentavos });
  return documento;
}

module.exports = { normalizarNfseMunicipal };
