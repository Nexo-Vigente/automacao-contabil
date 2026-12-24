'use strict';

const { nomeLocal, descendentes, descendentesExatos, descendente, texto, atributo, digitos } = require('./xml-util');

function protocolos(documento, tipo) {
  const tagChave = tipo === 'cte' ? 'chCTe' : 'chNFe';
  const tagProt = tipo === 'cte' ? 'protCTe' : 'protNFe';
  return descendentes(documento, tagProt).map((bloco) => {
    const info = descendente(bloco, 'infProt') || bloco;
    return { chave: digitos(texto(info, tagChave)), protocolo: texto(info, 'nProt'), status: texto(info, 'cStat') };
  });
}

function tipoInfNfe(no) {
  return texto(descendente(no, 'ide'), 'mod') === '65' ? 'nfce' : 'nfe';
}

function temAncestral(no, nome) {
  const alvo = String(nome).toLowerCase();
  for (let atual = no?.parentNode; atual; atual = atual.parentNode) {
    if (nomeLocal(atual).toLowerCase() === alvo) return true;
  }
  return false;
}

function ancestral(no, nome) {
  const alvo = String(nome).toLowerCase();
  for (let atual = no?.parentNode; atual; atual = atual.parentNode) {
    if (nomeLocal(atual).toLowerCase() === alvo) return atual;
  }
  return null;
}

function cancelamentoMunicipalIrmao(no) {
  const compNfse = ancestral(no, 'CompNfse');
  const cancelamento = compNfse ? descendente(compNfse, 'NfseCancelamento') : null;
  if (!cancelamento) return false;
  // ABRASF 1.x (ex.: Betha) exporta o bloco em toda NFS-e e informa o resultado
  // em InfConfirmacaoCancelamento/Sucesso. "false" = nota não cancelada.
  // ABRASF 2.x não tem Sucesso: a presença do bloco segue valendo como cancelamento.
  const sucesso = String(texto(cancelamento, 'Sucesso') || '').trim().toLowerCase();
  if (sucesso === 'false' || sucesso === '0') return false;
  const identificacao = descendente(cancelamento, 'IdentificacaoNfse') || cancelamento;
  const numeroCancelado = String(texto(identificacao, 'Numero') || '').trim();
  const numeroDocumento = String(texto(no, 'Numero') || texto(no, 'NumeroNfse') || '').trim();
  return !numeroCancelado || !numeroDocumento || numeroCancelado === numeroDocumento;
}

function extrairDocumentos(documento, identificacao) {
  if (!['documento', 'envelope'].includes(identificacao.classe)) return [];
  const itens = [];
  const raiz = documento.documentElement;
  const raizMin = nomeLocal(raiz).toLowerCase();
  for (const no of descendentes(documento, 'infNFe')) itens.push({ tipo: tipoInfNfe(no), no });
  for (const no of descendentes(documento, 'infCte')) itens.push({ tipo: 'cte', no });
  for (const no of descendentes(documento, 'infCFe')) {
    if (!temAncestral(no, 'CFeCanc')) itens.push({ tipo: 'cfe_sat', no });
  }
  for (const no of descendentesExatos(documento, 'infNFSe')) itens.push({ tipo: 'nfse_nacional', no });
  const nfseMunicipais = descendentesExatos(documento, 'InfNfse');
  for (const no of nfseMunicipais) itens.push({
    tipo: 'nfse_municipal', no,
    situacaoDeclaradaForcada: cancelamentoMunicipalIrmao(no) ? 'cancelada' : null,
  });
  for (const no of descendentesExatos(documento, 'NOTA_FISCAL')) itens.push({
    tipo: 'nfse_municipal', no, situacaoDeclaradaForcada: null,
  });
  if (!nfseMunicipais.length && (
    identificacao.tipo === 'nfse_municipal'
    || Number(identificacao.conteudos?.nfseMunicipal || 0) > 0
  )) {
    for (const no of descendentesExatos(documento, 'Nfse')) itens.push({
      tipo: 'nfse_municipal', no,
      situacaoDeclaradaForcada: cancelamentoMunicipalIrmao(no) ? 'cancelada' : null,
    });
  }

  if (!itens.length && identificacao.tipo === 'nfse_municipal') {
    itens.push({
      tipo: 'nfse_municipal',
      no: descendente(raiz, 'NOTA_FISCAL') || descendente(raiz, 'NotaFiscal') || descendente(raiz, 'Nfse') || raiz,
    });
  }
  const protNfe = protocolos(documento, 'nfe');
  const protCte = protocolos(documento, 'cte');
  return itens.map((item, indice) => {
    const id = digitos(String(atributo(item.no, 'Id') || '').replace(/^(NFe|CTe)/i, ''));
    const lista = item.tipo === 'cte' ? protCte : protNfe;
    const protocolo = lista.find((p) => p.chave && p.chave === id) || (lista.length === 1 ? lista[0] : null);
    return { ...item, indice, caminhoConteudo: `${item.tipo}[${indice}]`, protocolo };
  });
}

function chaveEvento(no) {
  return [texto(no, 'chNFe') || texto(no, 'chNFSe') || texto(no, 'chCTe'), texto(no, 'tpEvento'), texto(no, 'nSeqEvento') || ''].join('|');
}

function extrairEventos(documento, identificacao) {
  const raiz = documento.documentElement;
  const raizMin = nomeLocal(raiz).toLowerCase();
  const nosCancelamentoCfe = descendentesExatos(documento, 'CFeCanc');
  if (raizMin === 'cfecanc' && !nosCancelamentoCfe.includes(raiz)) nosCancelamentoCfe.unshift(raiz);
  const eventosCfe = nosCancelamentoCfe.map((no, indice) => {
    const info = descendente(no, 'infCFe') || no;
    return {
      no: info,
      complemento: { alvo: texto(info, 'chCanc') || atributo(info, 'chCanc'), tipoDocumento: 'cfe_sat' },
      tipoForcado: 'cancelamento', indice, caminhoConteudo: `evento_cfe_sat[${indice}]`,
    };
  });
  if (['procinutnfe', 'inutnfe', 'retinutnfe'].includes(raizMin)) {
    const bloco = descendente(raiz, 'infInut') || raiz;
    const alvo = [texto(bloco, 'CNPJ'), texto(bloco, 'mod'), texto(bloco, 'serie'), texto(bloco, 'nNFIni'), texto(bloco, 'nNFFin')]
      .filter(Boolean).join('|');
    return [{
      no: bloco,
      complemento: { alvo: `inutilizacao|${alvo}`, codigo: 'INUTILIZACAO', tipoDocumento: 'nfe' },
      tipoForcado: 'inutilizacao', indice: 0, caminhoConteudo: 'evento_inutilizacao_nfe[0]',
    }];
  }
  const grupos = new Map();
  const nosEvento = descendentes(documento, 'infEvento');
  if (['infevento', 'retevento', 'resevento'].includes(raizMin)) nosEvento.unshift(raiz);
  for (const no of nosEvento) {
    const chave = chaveEvento(no);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(no);
  }
  const saida = [...eventosCfe];
  for (const grupo of grupos.values()) {
    const pedido = grupo.find((no) => atributo(no, 'Id') || descendente(no, 'detEvento')) || grupo[0];
    const retorno = grupo.find((no) => texto(no, 'cStat')) || null;
    const alvoNfse = texto(pedido, 'chNFSe');
    const alvoCte = texto(pedido, 'chCTe');
    const indice = saida.length;
    saida.push({
      no: pedido,
      complemento: retorno ? {
        statusCodigo: texto(retorno, 'cStat'), statusDescricao: texto(retorno, 'xMotivo'),
        alvo: texto(retorno, 'chNFe') || texto(retorno, 'chNFSe') || texto(retorno, 'chCTe'),
        codigo: texto(retorno, 'tpEvento'), sequencia: texto(retorno, 'nSeqEvento'), ambiente: texto(retorno, 'tpAmb'),
        tipoDocumento: alvoCte ? 'cte' : (alvoNfse ? 'nfse' : 'nfe'),
      } : { tipoDocumento: alvoCte ? 'cte' : (alvoNfse ? 'nfse' : 'nfe') },
      indice,
      caminhoConteudo: `evento[${indice}]`,
    });
  }
  return saida;
}

module.exports = { extrairDocumentos, extrairEventos };
