'use strict';

const crypto = require('crypto');
const { criarObservacaoLegado } = require('../contratos/observacao-legado');
const { criarManifestoObservacoesLegado } = require('../contratos/manifesto-observacoes-legado');
const { parseNfeMercadoriaXmlMany, isNfeMercadoriaXml } = require('../../../utils/nfeMercadoriaXmlParse');
const { parseNfseXmlMany } = require('../../../utils/nfseXmlParse');
const {
  parseCfeSatXmlMany, isCfeSatXml, isCfeCancXml, detectarCfeCancMany, expandirAdSatSeBase64,
} = require('../../../utils/cfeSatXmlParse');
const {
  classificarNotaFiscal, isNfseServicoXml, detectarProcEventoNfe,
  isEventoCancelamento, cStatRetornoEventoNfe,
} = require('../../../utils/xmlFiscalClassificar');
const { avaliarReceitaFiscal } = require('../../financeiro/faturamento.service');

function hash(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex'); }
function digitos(valor) { return String(valor || '').replace(/\D/g, ''); }
function centavos(valor) { return Math.round((Number(valor) || 0) * 100); }
function competencia(valor) {
  const texto = String(valor || '').replace(/\D/g, '');
  return texto.length >= 6 ? `${texto.slice(0, 4)}-${texto.slice(4, 6)}` : null;
}
function decodificar(bytes) {
  const b = Buffer.from(bytes || []);
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  const declaracao = b.subarray(0, 256).toString('latin1');
  const encoding = ((declaracao.match(/encoding\s*=\s*["']([^"']+)/i) || [])[1] || '').toUpperCase();
  if (/ISO-8859-1|LATIN1/.test(encoding)) return b.toString('latin1');
  if (/WINDOWS-1252|CP1252/.test(encoding)) return new TextDecoder('windows-1252').decode(b);
  return b.toString('utf8').replace(/^\uFEFF/, '');
}

function identidade(parsed, evidencia, caminhoConteudo) {
  const chave = String(parsed.chave_acesso || '').trim().toUpperCase();
  const alternativas = [`binario:${evidencia.sha256}|${caminhoConteudo}`];
  if (chave) alternativas.unshift(chave);
  const prestador = digitos(parsed.prestador_doc || parsed.dados_parseados?.cnpjPrestador);
  const numero = String(parsed.numero_nfse || '').trim().toUpperCase();
  const verificacao = String(parsed.dados_parseados?.codigoVerificacao || '').trim().toUpperCase();
  if (prestador && numero && verificacao) alternativas.push(`nfse-verificacao:${prestador}|${numero}|${verificacao}`);
  return { tipo: chave ? 'chave_documental' : 'evidencia_binaria', valor: chave || alternativas[0], alternativas: [...new Set(alternativas)] };
}

function rascunho(parsed, formato, evidencia, caminhoConteudo, documentosEmpresa) {
  const principal = documentosEmpresa[0];
  const classif = classificarNotaFiscal(parsed, principal, formato);
  const sentido = classif.sentido === 'emitida' ? 'emitida' : classif.sentido === 'tomada' ? 'tomada' : 'indeterminado';
  const receita = avaliarReceitaFiscal(parsed, { origem: formato, sentido: sentido === 'tomada' ? 'tomada' : 'emitida' });
  const estado = parsed.situacao === 'cancelada' ? 'cancelado' : classif.status === 'erro' ? 'pendente' : 'ativo';
  let decisao = 'incluir';
  let regra = 'LEGADO_INCLUI_RECEITA';
  let valorProjetadoCentavos = centavos(receita.valorReceita);
  if (estado === 'pendente') { decisao = 'revisar'; regra = 'LEGADO_ERRO_DE_CLASSIFICACAO'; valorProjetadoCentavos = null; }
  else if (estado === 'cancelado') { decisao = 'excluir'; regra = 'LEGADO_DOCUMENTO_CANCELADO'; valorProjetadoCentavos = 0; }
  else if (sentido === 'tomada') { decisao = 'excluir'; regra = 'LEGADO_DOCUMENTO_TOMADO'; valorProjetadoCentavos = 0; }
  else if (classif.status === 'fora_faturamento' || receita.somenteNaoReceita) { decisao = 'excluir'; regra = 'LEGADO_FORA_DO_FATURAMENTO'; valorProjetadoCentavos = 0; }
  return {
    parsed, formato, identidade: identidade(parsed, evidencia, caminhoConteudo),
    estado, decisao, sentido, familia: classif.familia || 'indeterminada',
    competencia: competencia(parsed.competencia || parsed.data_competencia || parsed.data_emissao),
    valorBaseCentavos: Math.abs(centavos(parsed.valor_servico)), valorProjetadoCentavos, regra,
    evidencias: [{ arquivoId: evidencia.id, sha256: evidencia.sha256, caminhoConteudo }],
    avisos: [classif.motivo, receita.motivo].filter(Boolean),
  };
}

function escolherRepresentacao(atual, candidata) {
  if (!atual) return candidata;
  if ((atual.valorBaseCentavos || 0) === 0 && (candidata.valorBaseCentavos || 0) > 0) return candidata;
  return atual;
}

async function observarLegado(manifesto, { estabelecimento } = {}) {
  if (manifesto?.versaoContrato !== 'manifesto-recebimento.v1') throw new Error('IMPORTADOR_V2_SOMBRA_RECEBIMENTO_INVALIDO');
  const documentosEmpresa = [...new Set((estabelecimento?.documentos || []).map(digitos).filter(Boolean))];
  if (!documentosEmpresa.length) throw new Error('IMPORTADOR_V2_SOMBRA_ESTABELECIMENTO_AUSENTE');
  const rascunhos = [];
  const cancelamentos = new Set();
  const pendencias = [];
  for (const arquivo of manifesto.arquivos.filter((item) => item.resultadoTecnico.estado === 'unico')) {
    let xml;
    try { xml = expandirAdSatSeBase64(decodificar(await arquivo.lerBytes())); } catch (erro) {
      pendencias.push({ arquivoId: arquivo.id, codigo: 'LEGADO_FALHA_LEITURA', detalhe: erro.message }); continue;
    }
    const evento = detectarProcEventoNfe(xml);
    if (evento) {
      const retorno = cStatRetornoEventoNfe(xml);
      if (isEventoCancelamento(evento) && (!retorno || ['101', '135', '155'].includes(String(retorno)))) {
        const alvo = String(evento.chNFe || evento.chNFSe || '').trim().toUpperCase();
        if (alvo) cancelamentos.add(alvo);
      }
      continue;
    }
    if (isCfeCancXml(xml)) {
      for (const item of detectarCfeCancMany(xml)) if (item.chCanc) cancelamentos.add(String(item.chCanc).toUpperCase());
    }
    try {
      let itens = [];
      if (isCfeSatXml(xml)) itens = parseCfeSatXmlMany(xml).map((item, indice) => ({ ...item, formato: 'sat', caminho: `cfe[${indice}]` }));
      else if (isNfeMercadoriaXml(xml)) itens = parseNfeMercadoriaXmlMany(xml).map((item, indice) => ({ ...item, formato: item.parsed._origemFaturamento === 'nfce' ? 'nfce' : 'nfe', caminho: `nfe[${indice}]` }));
      else if (isNfseServicoXml(xml)) itens = parseNfseXmlMany(xml, { arquivo: arquivo.caminhoRelativo }).map((item, indice) => ({ ...item, formato: 'xml', caminho: `nfse[${indice}]` }));
      else { pendencias.push({ arquivoId: arquivo.id, codigo: 'LEGADO_FORMATO_NAO_SUPORTADO' }); continue; }
      for (const item of itens) rascunhos.push(rascunho(item.parsed, item.formato, arquivo, item.caminho, documentosEmpresa));
    } catch (erro) { pendencias.push({ arquivoId: arquivo.id, codigo: 'LEGADO_FALHA_PARSE', detalhe: erro.message }); }
  }
  const porIdentidade = new Map();
  for (const item of rascunhos) {
    const chave = item.identidade.valor;
    porIdentidade.set(chave, escolherRepresentacao(porIdentidade.get(chave), item));
  }
  const observacoes = [...porIdentidade.values()].map((item) => {
    const cancelado = item.identidade.alternativas.some((token) => cancelamentos.has(token));
    const final = cancelado ? { ...item, estado: 'cancelado', decisao: 'excluir', valorProjetadoCentavos: 0, regra: 'LEGADO_EVENTO_CANCELAMENTO' } : item;
    return criarObservacaoLegado({
      ...final,
      id: `leg_${hash(`${final.identidade.tipo}|${final.identidade.valor}`).slice(0, 24)}`,
    });
  }).sort((a, b) => a.id.localeCompare(b.id));
  return criarManifestoObservacoesLegado({
    tenantId: manifesto.tenantId, empresaId: manifesto.empresaId,
    observacoes, pendencias,
    totais: { observacoes: observacoes.length, pendencias: pendencias.length },
  });
}

module.exports = { observarLegado };
