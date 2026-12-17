'use strict';

const { descendente, descendentes, texto, atributo, chaveFiscal, centavos, percentual, dataFiscal, pessoa, ausencias } = require('../xml-util');

/** tpRetISSQN: 1 = não retido; 2 = retido pelo tomador; 3 = retido pelo intermediário. */
function issRetidoNacional(no) {
  const tipo = String(texto(no, 'tpRetISSQN') || '').trim();
  if (tipo === '1') return false;
  if (tipo === '2' || tipo === '3') return true;
  return null;
}

function normalizarNfseNacional(no) {
  const valores = descendente(no, 'valores');
  const valorServico = centavos(texto(valores, 'vServ') || texto(no, 'vServ'));
  const id = atributo(no, 'Id') || atributo(no, 'ID');
  const chave = chaveFiscal(id || texto(no, 'chNFSe'));
  const documento = {
    tipo: 'nfse_nacional', modelo: null, leiaute: atributo(no, 'versao'), provedor: 'sefaz_nacional',
    identidade: { chave, chavesAlternativas: [chave].filter(Boolean), numero: texto(no, 'nNFSe'), serie: null, codigoVerificacao: texto(no, 'cVerif'), protocolo: texto(no, 'nProt') },
    emitente: pessoa(descendente(no, 'emit') || descendente(no, 'prestador')),
    destinatario: pessoa(descendente(no, 'toma') || descendente(no, 'tomador')),
    datas: { emissao: dataFiscal(texto(no, 'dhEmi') || texto(no, 'dhProc')), competencia: dataFiscal(texto(no, 'dCompet') || texto(no, 'Competencia')), periodoPrestacaoInicio: null, periodoPrestacaoFim: null },
    valores: {
      documentoCentavos: valorServico,
      servicosCentavos: valorServico,
      produtosCentavos: null,
      liquidoCentavos: centavos(texto(valores, 'vLiq') || texto(no, 'vLiq')),
      descontoIncondicionalCentavos: centavos(texto(valores, 'vDescIncond') || texto(no, 'vDescIncond')),
      descontoCondicionalCentavos: centavos(texto(valores, 'vDescCond') || texto(no, 'vDescCond')),
      // ISS destacado. Optante do Simples sem destaque não traz vISSQN: fica null, não zero.
      issCentavos: centavos(texto(no, 'vISSQN')),
      aliquotaIssPercentual: percentual(texto(no, 'pAliqAplic') || texto(no, 'pAliq')),
      issRetido: issRetidoNacional(no),
    },
    itens: descendentes(no, 'cServ').map((item, indice) => ({ numero: String(indice + 1), codigo: null, descricao: texto(item, 'xDescServ'), ncm: null, cfop: null, codigoServico: texto(item, 'cTribNac') || texto(item, 'cTribMun'), valorCentavos: null })),
    situacaoDeclarada: texto(no, 'cStat'), referencias: [texto(no, 'chSubstda')].filter(Boolean)
      .map((chaveReferencia) => ({ tipo: 'substituicao', chave: chaveReferencia })), avisos: [],
  };
  documento.ausencias = ausencias({ chave: documento.identidade.chave, numero: documento.identidade.numero, emissao: documento.datas.emissao, competencia: documento.datas.competencia, valor: documento.valores.documentoCentavos });
  return documento;
}

module.exports = { normalizarNfseNacional };
