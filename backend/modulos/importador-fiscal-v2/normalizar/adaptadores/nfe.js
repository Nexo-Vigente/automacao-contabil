'use strict';

const { filho, descendente, descendentes, texto, textoFilho, atributo, digitos, centavos, dataFiscal, pessoa, ausencias } = require('../xml-util');

function normalizarNfe(no, contexto) {
  const ide = descendente(no, 'ide');
  const modelo = texto(ide, 'mod');
  const chaveId = String(atributo(no, 'Id') || atributo(no, 'ID') || '').replace(/^NFe/i, '') || null;
  const chaveXml = digitos(chaveId);
  const chaveProtocolo = digitos(contexto.protocolo?.chave);
  const chave = chaveXml || chaveProtocolo || null;
  const chavesAlternativas = [...new Set([chaveXml, chaveProtocolo].filter(Boolean))];
  const total = descendente(no, 'ICMSTot');
  const itens = descendentes(no, 'det').map((det, indice) => {
    const prod = descendente(det, 'prod');
    const imposto = descendente(det, 'imposto');
    const icms = descendente(imposto, 'ICMS');
    const ipi = descendente(imposto, 'IPI');
    return {
      numero: atributo(det, 'nItem') || String(indice + 1),
      codigo: texto(prod, 'cProd'), descricao: texto(prod, 'xProd'), ncm: texto(prod, 'NCM'),
      cfop: texto(prod, 'CFOP'), codigoServico: null, valorCentavos: centavos(texto(prod, 'vProd')),
      descontoCentavos: centavos(texto(prod, 'vDesc')),
      freteCentavos: centavos(texto(prod, 'vFrete')),
      seguroCentavos: centavos(texto(prod, 'vSeg')),
      outrasDespesasCentavos: centavos(texto(prod, 'vOutro')),
      ipiCentavos: centavos(texto(ipi, 'vIPI')),
      icmsStCentavos: centavos(texto(icms, 'vICMSST')),
      fcpStCentavos: centavos(texto(icms, 'vFCPST')),
      cst: texto(icms, 'CST'),
      csosn: texto(icms, 'CSOSN'),
    };
  });
  const documento = {
    tipo: modelo === '65' ? 'nfce' : 'nfe', modelo: modelo || null, leiaute: atributo(no, 'versao'), provedor: 'sefaz',
    identidade: {
      chave, chavesAlternativas, chaveXml, chaveProtocolo,
      numero: texto(ide, 'nNF'), serie: texto(ide, 'serie'), codigoVerificacao: null,
      protocolo: contexto.protocolo?.protocolo || null, tipoEmissao: texto(ide, 'tpEmis'),
      finalidade: texto(ide, 'finNFe'), tipoOperacao: texto(ide, 'tpNF'),
    },
    emitente: pessoa(descendente(no, 'emit')), destinatario: pessoa(descendente(no, 'dest')),
    datas: { emissao: dataFiscal(texto(ide, 'dhEmi') || texto(ide, 'dEmi')), competencia: null, periodoPrestacaoInicio: null, periodoPrestacaoFim: null },
    valores: {
      documentoCentavos: centavos(textoFilho(total, 'vNF')),
      servicosCentavos: null,
      produtosCentavos: centavos(textoFilho(total, 'vProd')),
      liquidoCentavos: null,
      descontoIncondicionalCentavos: centavos(textoFilho(total, 'vDesc')),
      icmsStCentavos: centavos(textoFilho(total, 'vST')),
      fcpStCentavos: centavos(textoFilho(total, 'vFCPST')),
      ipiCentavos: centavos(textoFilho(total, 'vIPI')),
      freteCentavos: centavos(textoFilho(total, 'vFrete')),
      seguroCentavos: centavos(textoFilho(total, 'vSeg')),
      outrasDespesasCentavos: centavos(textoFilho(total, 'vOutro')),
    },
    itens,
    situacaoDeclarada: contexto.protocolo?.status || null,
    referencias: descendentes(no, 'refNFe').map((item) => digitos(item.textContent)).filter(Boolean)
      .map((chaveReferencia) => ({ tipo: texto(ide, 'finNFe') === '4' ? 'devolucao' : 'referencia', chave: chaveReferencia })),
    avisos: [],
  };
  documento.ausencias = ausencias({ chave: documento.identidade.chave, numero: documento.identidade.numero, emissao: documento.datas.emissao, valor: documento.valores.documentoCentavos });
  return documento;
}

module.exports = { normalizarNfe };
