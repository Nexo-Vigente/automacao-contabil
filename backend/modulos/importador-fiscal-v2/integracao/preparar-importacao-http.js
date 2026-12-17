'use strict';

const crypto = require('crypto');
const { receberConteudosManuais } = require('../conectores/manual/receber-conteudos');
const { identificarManifesto } = require('../identificar/identificar-manifesto');
const { normalizarManifesto } = require('../normalizar/normalizar-manifesto');
const { consolidarIdentidades } = require('../consolidar/consolidar-identidades');
const { resolverEstados } = require('../estados/resolver-estados');
const { projetarFaturamento } = require('../projetar/projetar-faturamento');
const { carregarReferenciasHistoricas } = require('./referencias-historicas');

function dataBanco(valor) { return valor ? String(valor).slice(0, 10) : null; }
function reais(centavos) { return Number.isInteger(centavos) ? centavos / 100 : null; }
function competenciaBanco(valor) { return String(valor || '').replace(/\D/g, '').slice(0, 6) || null; }

function origemDocumento(tipo) {
  if (tipo === 'nfce') return 'nfce';
  if (tipo === 'nfe') return 'nfe';
  if (tipo === 'cfe_sat') return 'sat';
  return 'xml';
}

function converterDocumento(documento, estado, projecoes, entrada) {
  const descricao = documento.itens.map((item) => item.descricao).filter(Boolean).join(' | ') || null;
  const codigoServico = documento.itens.map((item) => item.codigoServico).find(Boolean) || null;
  const itens = documento.itens.map((item) => ({
    numero: item.numero, codigo: item.codigo, xProd: item.descricao, descricao: item.descricao,
    ncm: item.ncm, cfop: item.cfop, codigoServico: item.codigoServico,
    valor: reais(item.valorCentavos), valorCentavos: item.valorCentavos,
  }));
  const situacao = estado.estado === 'cancelado' ? 'cancelada' : 'ativa';
  const valorDocumento = reais(documento.valores.documentoCentavos) || 0;
  return {
    origem: origemDocumento(documento.tipo),
    arquivo: entrada?.arquivo || documento.caminhoConteudo,
    conteudo: entrada?.conteudo || '',
    parsed: {
      numero_nfse: documento.identidade.numero || null,
      chave_acesso: documento.identidade.chave || null,
      data_emissao: dataBanco(documento.datas.emissao),
      data_competencia: dataBanco(documento.datas.competencia || documento.datas.emissao),
      competencia: competenciaBanco(projecoes.find((item) => item.competencia)?.competencia),
      situacao,
      tomador_doc: documento.destinatario.documento || null,
      tomador_nome: documento.destinatario.nome || null,
      prestador_doc: documento.emitente.documento || null,
      prestador_nome: documento.emitente.nome || null,
      descricao_servico: descricao,
      valor_servico: valorDocumento,
      valor_iss: reais(documento.valores.issCentavos),
      valor_liquido: reais(documento.valores.liquidoCentavos) ?? valorDocumento,
      aliquota_iss: Number.isFinite(documento.valores.aliquotaIssPercentual)
        ? documento.valores.aliquotaIssPercentual : null,
      codigo_servico: codigoServico,
      dados_parseados: {
        layoutDetectado: documento.tipo === 'cfe_sat' ? 'sat' : documento.tipo,
        importadorFiscal: 'v2', modelo: documento.modelo, serie: documento.identidade.serie,
        tpEmis: documento.identidade.tipoEmissao, finNFe: documento.identidade.finalidade,
        tpNF: documento.identidade.tipoOperacao, cnpjPrestador: documento.emitente.documento || null,
        razaoPrestador: documento.emitente.nome || null, itens,
        valoresFiscaisV2: documento.valores,
        referencias: documento.referencias, evidenciaV2: documento.evidencia,
        estadoV2: { estado: estado.estado, regra: estado.regra },
      },
    },
    decisaoV2: {
      estado: estado.estado,
      sentido: projecoes.find((item) => item.sentido)?.sentido || 'indeterminado',
      valorReceita: projecoes.filter((item) => item.decisao === 'incluir')
        .reduce((soma, item) => soma + item.valorProjetadoCentavos, 0) / 100,
      inclui: projecoes.some((item) => item.decisao === 'incluir'),
      regras: [...new Set(projecoes.map((item) => item.regra))],
      projecoes,
    },
  };
}

function chaveExecucaoDe(recebimento) {
  return crypto.createHash('sha256').update(`${recebimento.tenantId}|${recebimento.empresaId}|${recebimento.id}`).digest('hex');
}

async function prepararDeRecebimento({
  recebimento, empresa, origem = 'manual', entradas = null, observar = null,
  buscarReferenciasHistoricas = carregarReferenciasHistoricas,
} = {}) {
  const etapa = async (nome, dados = {}) => {
    if (typeof observar === 'function') await observar({ etapa: nome, ...dados });
  };
  await etapa('identificacao', { estado: 'iniciada' });
  const identificacao = await identificarManifesto(recebimento);
  await etapa('identificacao', { estado: 'concluida', totais: identificacao.totais });
  await etapa('normalizacao', { estado: 'iniciada' });
  const normalizacao = await normalizarManifesto(recebimento, identificacao);
  await etapa('normalizacao', { estado: 'concluida', totais: normalizacao.totais });
  await etapa('identidades', { estado: 'iniciada' });
  const identidades = await consolidarIdentidades(normalizacao);
  await etapa('identidades', { estado: 'concluida', totais: identidades.totais });
  const referenciasHistoricas = typeof buscarReferenciasHistoricas === 'function'
    ? await buscarReferenciasHistoricas({ empresaId: empresa.id, identidades })
    : [];
  await etapa('estados', { estado: 'iniciada' });
  const estados = await resolverEstados(identidades, {
    coberturaEventos: recebimento.estado === 'completo'
      ? { estado: 'completa', fonte: origem, criterio: 'manifesto_integral' }
      : { estado: 'parcial', fonte: origem, criterio: 'manifesto_incompleto' },
    referenciasHistoricas,
  });
  await etapa('estados', { estado: 'concluida', totais: estados.totais });
  const cnpj = String(empresa.cnpj || '').replace(/\D/g, '');
  await etapa('projecao', { estado: 'iniciada' });
  const projecoes = await projetarFaturamento(identidades, estados, {
    estabelecimento: { documentoPrincipal: cnpj, documentos: [cnpj], criterio: 'cnpj_cadastrado_da_empresa' },
  });
  await etapa('projecao', { estado: 'concluida', totais: projecoes.totais });
  const bloqueios = [];
  if (recebimento.estado !== 'completo') bloqueios.push('RECEBIMENTO_INCOMPLETO');
  if (normalizacao.pendencias.length) bloqueios.push('NORMALIZACAO_COM_PENDENCIAS');
  if (estados.eventosPendentes.length) bloqueios.push('EVENTOS_PENDENTES');
  if (projecoes.totais.revisar || projecoes.pendencias.length) bloqueios.push('PROJECAO_REQUER_REVISAO');
  const nomePorArquivoId = new Map(recebimento.arquivos.map((item) => [item.id, item.nome]));
  const documentoPorIdDetalhe = new Map(identidades.documentos.map((item) => [item.id, item]));
  const detalhePendencia = (item) => {
    if (item?.detalhe || item?.motivo) return item.detalhe || item.motivo;
    if (item?.referencia) {
      const documento = documentoPorIdDetalhe.get(item.documentoId);
      const origem = documento?.identidade?.chave || documento?.identidade?.numero || item.documentoId || 'desconhecido';
      const alvo = item.referencia.chave || item.referencia.numero || 'desconhecido';
      return `Documento ${origem} referencia ${alvo}, que não foi localizado no pacote nem no histórico da empresa.`;
    }
    return null;
  };
  const detalhesBloqueios = [
    ...normalizacao.pendencias.map((item) => ({
      codigo: item.codigo,
      arquivo: nomePorArquivoId.get(item.arquivoId) || null,
      detalhe: item.detalhe || null,
    })),
    ...estados.eventosPendentes.map((item) => ({
      codigo: item.codigo || 'EVENTO_PENDENTE',
      detalhe: item.motivo || item.detalhe || (item.alvo?.chave
        ? `Evento da nota ${item.alvo.chave}, que não foi localizada no pacote nem no histórico da empresa.`
        : null),
    })),
    ...projecoes.pendencias.map((item) => ({
      codigo: item.codigo || item.erro || 'PROJECAO_REQUER_REVISAO',
      detalhe: detalhePendencia(item),
    })),
  ];

  const arquivoPorId = new Map();
  for (let indice = 0; indice < recebimento.arquivos.length; indice += 1) {
    const item = recebimento.arquivos[indice];
    let conteudo = entradas?.[indice]?.conteudo;
    if (conteudo == null && typeof item.lerBytes === 'function') {
      conteudo = Buffer.from(await item.lerBytes()).toString('latin1');
    }
    arquivoPorId.set(item.id, {
      arquivo: entradas?.[indice]?.arquivo || item.nome,
      conteudo: conteudo || '',
    });
  }
  const docPorId = new Map(identidades.documentos.map((item) => [item.id, item]));
  const estadoPorGrupo = new Map(estados.estados.map((item) => [item.grupoId, item]));
  const projPorGrupo = new Map();
  for (const item of projecoes.projecoes) {
    if (!projPorGrupo.has(item.grupoId)) projPorGrupo.set(item.grupoId, []);
    projPorGrupo.get(item.grupoId).push(item);
  }
  const planos = identidades.grupos.map((grupo) => {
    const documento = docPorId.get(grupo.documentoReferenciaId) || docPorId.get(grupo.documentoIds[0]);
    return converterDocumento(documento, estadoPorGrupo.get(grupo.id), projPorGrupo.get(grupo.id) || [], arquivoPorId.get(documento.arquivoId));
  });
  await etapa('preparacao', {
    estado: bloqueios.length ? 'bloqueada' : 'concluida',
    totais: { planos: planos.length, bloqueios: detalhesBloqueios.length },
    bloqueios: detalhesBloqueios,
  });
  return {
    estado: bloqueios.length ? 'bloqueado' : 'pronto', completa: bloqueios.length === 0,
    bloqueios, detalhesBloqueios, recebimento, identificacao, normalizacao, identidades, estados, projecoes, planos,
    chaveExecucao: chaveExecucaoDe(recebimento),
  };
}

async function prepararImportacaoHttp({ tenantId, empresa, entradas, origem = 'manual' } = {}) {
  const recebimento = await receberConteudosManuais({ tenantId, empresaId: empresa.id, entradas });
  return prepararDeRecebimento({ recebimento, empresa, origem, entradas });
}

module.exports = { prepararImportacaoHttp, prepararDeRecebimento, converterDocumento, origemDocumento };
