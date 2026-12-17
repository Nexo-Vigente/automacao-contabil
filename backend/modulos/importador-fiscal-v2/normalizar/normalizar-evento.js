'use strict';

const { descendente, texto, atributo, chaveFiscal, dataFiscal, ausencias } = require('./xml-util');

const TIPOS = Object.freeze({
  '110111': 'cancelamento', '101101': 'cancelamento', '110110': 'carta_correcao',
  '110112': 'encerramento', '110113': 'epec', '210200': 'confirmacao_operacao',
});

function normalizarEvento(no, complemento = {}, tipoForcado = null) {
  const alvo = texto(no, 'chNFe') || texto(no, 'chNFSe') || texto(no, 'chCTe') || texto(no, 'chCanc') || complemento.alvo || null;
  let codigo = texto(no, 'tpEvento') || complemento.codigo || null;
  const id = atributo(no, 'Id') || atributo(no, 'ID');
  if (!codigo && /^EVT/i.test(String(id || ''))) codigo = String(id).match(/(101\d{3})/)?.[1] || null;
  const tipoDocumento = texto(no, 'chCTe') || complemento.tipoDocumento === 'cte' ? 'cte'
    : texto(no, 'chNFSe') || complemento.tipoDocumento === 'nfse' ? 'nfse'
      : texto(no, 'chCanc') || complemento.tipoDocumento === 'cfe_sat' ? 'cfe_sat' : 'nfe';
  const statusCodigo = complemento.statusCodigo || texto(no, 'cStat');
  const statusDescricao = complemento.statusDescricao || texto(no, 'xMotivo') || texto(no, 'xDesc') || texto(no, 'descEvento');
  const evento = {
    tipoDocumento,
    tipo: tipoForcado || TIPOS[codigo] || (tipoDocumento === 'cfe_sat' ? 'cancelamento' : null),
    codigo,
    alvo: { chave: chaveFiscal(alvo), identidadeAlternativa: id || null },
    sequencia: texto(no, 'nSeqEvento') || complemento.sequencia || null,
    protocolo: texto(descendente(no, 'detEvento'), 'nProt') || complemento.protocolo || texto(no, 'nProt') || null,
    data: dataFiscal(texto(no, 'dhEvento') || texto(no, 'dhRegEvento') || texto(no, 'dEmi')),
    ambiente: texto(no, 'tpAmb') || complemento.ambiente || null,
    homologacao: statusCodigo || null,
    statusDeclarado: { codigo: statusCodigo || null, descricao: statusDescricao || null },
    avisos: [],
  };
  evento.ausencias = ausencias({ alvo: evento.alvo.chave, codigo: evento.codigo, data: evento.data, homologacao: evento.homologacao });
  return evento;
}

module.exports = { normalizarEvento };
