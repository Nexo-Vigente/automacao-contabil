'use strict';

const { descendente, texto, atributo, digitos, centavos, dataFiscal, pessoa, ausencias } = require('../xml-util');

function normalizarCte(no, contexto) {
  const ide = descendente(no, 'ide');
  const chaveXml = digitos(String(atributo(no, 'Id') || '').replace(/^CTe/i, ''));
  const chaveProtocolo = digitos(contexto.protocolo?.chave);
  const documento = {
    tipo: 'cte', modelo: texto(ide, 'mod') || '57', leiaute: atributo(no, 'versao'), provedor: 'sefaz',
    identidade: { chave: chaveXml || chaveProtocolo || null, chavesAlternativas: [...new Set([chaveXml, chaveProtocolo].filter(Boolean))], chaveXml, chaveProtocolo, numero: texto(ide, 'nCT'), serie: texto(ide, 'serie'), codigoVerificacao: null, protocolo: contexto.protocolo?.protocolo || null },
    emitente: pessoa(descendente(no, 'emit')), destinatario: pessoa(descendente(no, 'dest') || descendente(no, 'rem')),
    datas: { emissao: dataFiscal(texto(ide, 'dhEmi') || texto(ide, 'dEmi')), competencia: null, periodoPrestacaoInicio: null, periodoPrestacaoFim: null },
    valores: { documentoCentavos: centavos(texto(descendente(no, 'vPrest'), 'vTPrest')), servicosCentavos: null, produtosCentavos: null, liquidoCentavos: null },
    itens: [], situacaoDeclarada: contexto.protocolo?.status || null, referencias: [], avisos: [],
  };
  documento.ausencias = ausencias({ chave: documento.identidade.chave, numero: documento.identidade.numero, emissao: documento.datas.emissao, valor: documento.valores.documentoCentavos });
  return documento;
}

module.exports = { normalizarCte };
