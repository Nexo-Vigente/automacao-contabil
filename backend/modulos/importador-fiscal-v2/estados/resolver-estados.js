'use strict';

const crypto = require('crypto');
const { criarEstadoDocumento } = require('../contratos/estado-documento');
const { criarManifestoEstados } = require('../contratos/manifesto-estados');
const { consolidarEventos } = require('./consolidar-eventos');
const { chaveFiscal } = require('../normalizar/xml-util');

const CODIGOS_CANCELAMENTO = new Set(['110111', '110112', '101101', '105102', '105104']);
const STATUS_HOMOLOGADOS = new Set(['101', '135', '155']);

function hashCurto(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 24); }
function normalizar(valor) { return String(valor ?? '').trim().toLowerCase(); }
function chave(valor) { return chaveFiscal(valor) || ''; }
function situacaoDocumentoCancelada(documento) {
  const valor = normalizar(documento?.situacaoDeclarada).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/\bcancelad[oa]\b|\bcancelamento\b/.test(valor)) return true;
  if (['nfe', 'nfce', 'cte'].includes(documento?.tipo) && STATUS_HOMOLOGADOS.has(valor)) return true;
  return false;
}

function validarCobertura(cobertura) {
  const estado = cobertura?.estado || 'parcial';
  if (!['completa', 'parcial'].includes(estado)) throw new Error('IMPORTADOR_V2_COBERTURA_EVENTOS_INVALIDA');
  if (estado === 'completa' && !String(cobertura?.fonte || '').trim()) throw new Error('IMPORTADOR_V2_COBERTURA_COMPLETA_SEM_FONTE');
  return Object.freeze({
    estado,
    fonte: cobertura?.fonte || null,
    ate: cobertura?.ate || null,
    criterio: cobertura?.criterio || (estado === 'completa' ? 'consulta_integral_de_eventos' : 'entrada_nao_prova_ausencia_de_evento'),
  });
}

function eventoCancelamento(evento) {
  return evento.tipo === 'cancelamento' || CODIGOS_CANCELAMENTO.has(String(evento.codigo || ''));
}

function homologacaoEvento(evento) {
  const status = String(evento.homologacao || '').trim();
  if (!eventoCancelamento(evento)) return { comprovado: false, motivo: 'EVENTO_NAO_ALTERA_ESTADO' };
  if (status) return STATUS_HOMOLOGADOS.has(status)
    ? { comprovado: true, motivo: 'CANCELAMENTO_HOMOLOGADO' }
    : { comprovado: false, motivo: 'CANCELAMENTO_NAO_HOMOLOGADO' };
  if (evento.tipoDocumento === 'cfe_sat') return { comprovado: true, motivo: 'CANCELAMENTO_SAT_DOCUMENTAL' };
  if (evento.tipoDocumento === 'nfse' && ['101101', '105102', '105104'].includes(String(evento.codigo || ''))) {
    return { comprovado: true, motivo: 'CANCELAMENTO_NFSE_DOCUMENTAL' };
  }
  return { comprovado: false, motivo: 'CANCELAMENTO_SEM_HOMOLOGACAO' };
}

function indices(manifesto) {
  const documentoPorId = new Map(manifesto.documentos.map((item) => [item.id, item]));
  const grupoPorId = new Map(manifesto.grupos.map((item) => [item.id, item]));
  const grupoPorDocumento = new Map();
  const grupoPorChave = new Map();
  const grupoPorNumeroEmitente = new Map();
  for (const grupo of manifesto.grupos) {
    for (const documentoId of grupo.documentoIds) {
      grupoPorDocumento.set(documentoId, grupo);
      const documento = documentoPorId.get(documentoId);
      const chaves = [documento?.identidade?.chave, ...(documento?.identidade?.chavesAlternativas || [])].map(chave).filter(Boolean);
      for (const item of chaves) grupoPorChave.set(item, grupo);
      const numero = normalizar(documento?.identidade?.numero);
      const emitente = chave(documento?.emitente?.documento);
      if (numero && emitente) grupoPorNumeroEmitente.set(`${emitente}|${numero}`, grupo);
    }
  }
  return { documentoPorId, grupoPorId, grupoPorDocumento, grupoPorChave, grupoPorNumeroEmitente };
}

function localizarReferencia(referencia, documento, mapa) {
  if (referencia?.chave) return mapa.grupoPorChave.get(chave(referencia.chave)) || null;
  if (referencia?.numero) {
    return mapa.grupoPorNumeroEmitente.get(`${chave(documento.emitente?.documento)}|${normalizar(referencia.numero)}`) || null;
  }
  return null;
}

function relacoesDocumentais(manifesto, mapa, referenciasHistoricas = []) {
  const substituicoes = new Map();
  const devolucoes = new Map();
  const pendencias = [];
  const externas = [];
  const historicoPorChave = new Map(referenciasHistoricas
    .map((item) => [chave(item?.chave), item])
    .filter(([item]) => item));
  for (const documento of manifesto.documentos) {
    const origem = mapa.grupoPorDocumento.get(documento.id);
    for (const referencia of documento.referencias || []) {
      if (!referencia || typeof referencia !== 'object') continue;
      const destino = referencia.tipo === 'substituicao' ? substituicoes : referencia.tipo === 'devolucao' ? devolucoes : null;
      if (!destino) continue;
      const alvo = localizarReferencia(referencia, documento, mapa);
      if (!alvo) {
        const alvoHistorico = referencia?.chave ? historicoPorChave.get(chave(referencia.chave)) : null;
        if (alvoHistorico) {
          externas.push({
            tipo: referencia.tipo,
            documentoId: documento.id,
            grupoOrigemId: origem?.id || null,
            referencia,
            alvo: alvoHistorico,
          });
          continue;
        }
        pendencias.push({ codigo: 'REFERENCIA_SEM_DOCUMENTO_ALVO', documentoId: documento.id, grupoOrigemId: origem?.id || null, referencia });
        continue;
      }
      if (alvo.id === origem?.id) continue;
      if (!destino.has(alvo.id)) destino.set(alvo.id, []);
      destino.get(alvo.id).push({ grupoOrigemId: origem.id, documentoId: documento.id, referencia });
    }
  }
  return { substituicoes, devolucoes, pendencias, externas };
}

async function resolverEstados(manifesto, {
  coberturaEventos, referenciasHistoricas = [], agora = () => new Date(),
} = {}) {
  if (manifesto?.versaoContrato !== 'manifesto-identidades.v1') throw new Error('IMPORTADOR_V2_ESTADOS_IDENTIDADES_INVALIDAS');
  const cobertura = validarCobertura(coberturaEventos);
  const iniciadoEm = agora().toISOString();
  const mapa = indices(manifesto);
  const eventos = consolidarEventos(manifesto.eventos);
  const eventosPorGrupo = new Map();
  const eventosPendentes = [];
  const eventosForaEscopo = [];

  for (const item of eventos) {
    const evento = item.evento;
    const homologacao = homologacaoEvento(evento);
    if (homologacao.motivo === 'EVENTO_NAO_ALTERA_ESTADO') continue;
    const alvo = mapa.grupoPorChave.get(chave(evento.alvo?.chave));
    if (!alvo) {
      const somenteJanelaPosterior = item.evidencias.length > 0
        && item.evidencias.every((evidencia) => evidencia.escopoEvento === 'posterior');
      if (somenteJanelaPosterior) {
        eventosForaEscopo.push({
          codigo: 'EVENTO_POSTERIOR_SEM_DOCUMENTO_ALVO_NA_COMPETENCIA',
          eventoIds: item.eventoIds, alvo: evento.alvo, homologacao,
          evidencias: item.evidencias,
        });
        continue;
      }
      eventosPendentes.push({ codigo: 'EVENTO_SEM_DOCUMENTO_ALVO', eventoIds: item.eventoIds, alvo: evento.alvo, homologacao });
      continue;
    }
    if (!homologacao.comprovado) {
      if (homologacao.motivo !== 'EVENTO_NAO_ALTERA_ESTADO') {
        eventosPendentes.push({ codigo: homologacao.motivo, eventoIds: item.eventoIds, grupoId: alvo.id, homologacao: evento.homologacao || null });
      }
      continue;
    }
    if (!eventosPorGrupo.has(alvo.id)) eventosPorGrupo.set(alvo.id, []);
    eventosPorGrupo.get(alvo.id).push({ ...item, homologacao });
  }

  const relacoes = relacoesDocumentais(manifesto, mapa, referenciasHistoricas);
  const estadosPreliminares = new Map();
  for (const grupo of manifesto.grupos) {
    const documentosDoGrupo = grupo.documentoIds.map((id) => mapa.documentoPorId.get(id)).filter(Boolean);
    const cancelamentosDeclarados = documentosDoGrupo.filter(situacaoDocumentoCancelada);
    if (grupo.estado === 'conflitante') {
      estadosPreliminares.set(grupo.id, { estado: 'conflitante', regra: 'IDENTIDADE_CONFLITANTE', evidencias: grupo.conflitos, pendencias: [] });
    } else if ((eventosPorGrupo.get(grupo.id) || []).length) {
      const aplicados = eventosPorGrupo.get(grupo.id);
      estadosPreliminares.set(grupo.id, {
        estado: 'cancelado', regra: 'EVENTO_CANCELAMENTO_COMPROVADO',
        eventoIds: aplicados.map((item) => item.id).sort(),
        evidencias: aplicados.flatMap((item) => item.evidencias), pendencias: [],
      });
    } else if (cancelamentosDeclarados.length) {
      estadosPreliminares.set(grupo.id, {
        estado: 'cancelado', regra: 'SITUACAO_DOCUMENTAL_CANCELADA', eventoIds: [],
        evidencias: cancelamentosDeclarados.map((item) => ({
          documentoId: item.id, arquivoId: item.arquivoId,
          situacaoDeclarada: item.situacaoDeclarada, evidencia: item.evidencia,
        })), pendencias: [],
      });
    } else if (cobertura.estado === 'completa') {
      estadosPreliminares.set(grupo.id, { estado: 'ativo', regra: 'SEM_EVENTO_EM_COBERTURA_COMPLETA', evidencias: [], pendencias: [] });
    } else {
      estadosPreliminares.set(grupo.id, {
        estado: 'pendente', regra: 'COBERTURA_EVENTOS_PARCIAL', evidencias: [],
        pendencias: [{ codigo: 'AUSENCIA_DE_EVENTO_NAO_COMPROVADA' }],
      });
    }
  }

  const estados = manifesto.grupos.map((grupo) => {
    const base = estadosPreliminares.get(grupo.id);
    let final = base;
    const substitutos = relacoes.substituicoes.get(grupo.id) || [];
    const substitutosValidos = substitutos.filter((item) => estadosPreliminares.get(item.grupoOrigemId)?.estado === 'ativo');
    const devolucoes = relacoes.devolucoes.get(grupo.id) || [];
    const devolucoesValidas = devolucoes.filter((item) => estadosPreliminares.get(item.grupoOrigemId)?.estado === 'ativo');

    if (!['conflitante', 'cancelado'].includes(base.estado) && substitutosValidos.length) {
      final = {
        estado: 'substituido', regra: 'DOCUMENTO_POSTERIOR_SUBSTITUI_ORIGINAL',
        grupoIdsRelacionados: substitutosValidos.map((item) => item.grupoOrigemId).sort(),
        evidencias: substitutosValidos, pendencias: [],
      };
    } else if (!['conflitante', 'cancelado', 'substituido'].includes(base.estado) && devolucoesValidas.length) {
      const valores = devolucoesValidas.map((item) => mapa.grupoPorId.get(item.grupoOrigemId)?.valorConsolidadoCentavos);
      const valoresValidos = valores.filter((valor) => Number.isInteger(valor) && valor >= 0);
      const devolvido = valoresValidos.length === valores.length ? valoresValidos.reduce((soma, valor) => soma + valor, 0) : null;
      if (Number.isInteger(grupo.valorConsolidadoCentavos) && Number.isInteger(devolvido) && devolvido > 0) {
        final = {
          estado: devolvido >= grupo.valorConsolidadoCentavos ? 'devolvido_total' : 'devolvido_parcial',
          regra: devolvido >= grupo.valorConsolidadoCentavos ? 'DEVOLUCAO_TOTAL_DOCUMENTADA' : 'DEVOLUCAO_PARCIAL_DOCUMENTADA',
          valorDevolvidoCentavos: devolvido,
          grupoIdsRelacionados: devolucoesValidas.map((item) => item.grupoOrigemId).sort(),
          evidencias: devolucoesValidas, pendencias: [],
        };
      }
    }
    return criarEstadoDocumento({
      grupoId: grupo.id, estado: final.estado, regra: final.regra,
      valorDocumentoCentavos: grupo.valorConsolidadoCentavos,
      valorDevolvidoCentavos: final.valorDevolvidoCentavos,
      eventoIds: final.eventoIds, grupoIdsRelacionados: final.grupoIdsRelacionados,
      coberturaEventos: cobertura, evidencias: final.evidencias, pendencias: final.pendencias,
    });
  }).sort((a, b) => a.grupoId.localeCompare(b.grupoId));

  const contar = (estado) => estados.filter((item) => item.estado === estado).length;
  const pendencias = [...manifesto.pendencias, ...relacoes.pendencias];
  const totais = {
    grupos: estados.length,
    eventosRecebidos: manifesto.eventos.length,
    eventosCanonicos: eventos.length,
    eventosPendentes: eventosPendentes.length,
    eventosForaEscopo: eventosForaEscopo.length,
    ativos: contar('ativo'), cancelados: contar('cancelado'), substituidos: contar('substituido'),
    devolvidosTotais: contar('devolvido_total'), devolvidosParciais: contar('devolvido_parcial'),
    conflitantes: contar('conflitante'), pendentes: contar('pendente'), pendencias: pendencias.length,
  };
  return criarManifestoEstados({
    id: `est_${hashCurto(`${manifesto.id}|${iniciadoEm}`)}`,
    manifestoIdentidadesId: manifesto.id, tenantId: manifesto.tenantId, empresaId: manifesto.empresaId,
    iniciadoEm, concluidoEm: agora().toISOString(), coberturaEventos: cobertura,
    totais, estados, eventos, eventosPendentes, eventosForaEscopo, pendencias,
    relacoesExternas: relacoes.externas,
  });
}

module.exports = { resolverEstados, homologacaoEvento };
