'use strict';

const { descendente, descendentes, texto, atributo, digitos, centavos, dataFiscal, pessoa, ausencias } = require('../xml-util');

function normalizarCfe(no) {
  const ide = descendente(no, 'ide');
  const id = String(atributo(no, 'Id') || atributo(no, 'ID') || '');
  const itens = descendentes(no, 'det').map((det, indice) => {
    const prod = descendente(det, 'prod');
    return { numero: atributo(det, 'nItem') || String(indice + 1), codigo: texto(prod, 'cProd'), descricao: texto(prod, 'xProd'), ncm: texto(prod, 'NCM'), cfop: texto(prod, 'CFOP'), codigoServico: null, valorCentavos: centavos(texto(prod, 'vItem')) };
  });
  const documento = {
    tipo: 'cfe_sat', modelo: '59', leiaute: atributo(no, 'versao'), provedor: 'sat',
    identidade: { chave: digitos(id.replace(/^CFe/i, '')), chavesAlternativas: [digitos(id.replace(/^CFe/i, ''))].filter(Boolean), numero: texto(ide, 'nCFe'), serie: texto(ide, 'nserieSAT'), codigoVerificacao: null, protocolo: null },
    emitente: pessoa(descendente(no, 'emit')), destinatario: pessoa(descendente(no, 'dest')),
    datas: { emissao: dataFiscal(texto(ide, 'dEmi')), competencia: null, periodoPrestacaoInicio: null, periodoPrestacaoFim: null },
    valores: { documentoCentavos: centavos(texto(descendente(no, 'total'), 'vCFe')), servicosCentavos: null, produtosCentavos: null, liquidoCentavos: null },
    itens, situacaoDeclarada: null, referencias: [], avisos: [],
  };
  documento.ausencias = ausencias({ chave: documento.identidade.chave, numero: documento.identidade.numero, emissao: documento.datas.emissao, valor: documento.valores.documentoCentavos });
  return documento;
}

module.exports = { normalizarCfe };
