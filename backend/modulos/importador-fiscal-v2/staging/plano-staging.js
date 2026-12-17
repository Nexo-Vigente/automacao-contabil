'use strict';

const crypto = require('crypto');

function serializarEstavel(valor) {
  if (Array.isArray(valor)) return `[${valor.map(serializarEstavel).join(',')}]`;
  if (valor && typeof valor === 'object') return `{${Object.keys(valor).sort().map((chave) => `${JSON.stringify(chave)}:${serializarEstavel(valor[chave])}`).join(',')}}`;
  return JSON.stringify(valor);
}

function hash(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex'); }

function conteudoSemantico(manifesto) {
  return {
    tenantId: manifesto.tenantId,
    empresaId: manifesto.empresaId,
    estabelecimento: manifesto.estabelecimento,
    totais: manifesto.totais,
    porCompetencia: manifesto.porCompetencia,
    projecoes: manifesto.projecoes.map((item) => ({
      grupoId: item.grupoId, fragmento: item.fragmento, decisao: item.decisao,
      sentido: item.sentido, familia: item.familia, competencia: item.competencia,
      valorBaseCentavos: item.valorBaseCentavos,
      valorProjetadoCentavos: item.valorProjetadoCentavos,
      regra: item.regra, itemNumeros: item.itemNumeros,
      evidencias: item.evidencias, pendencias: item.pendencias,
    })).sort((a, b) => serializarEstavel(a).localeCompare(serializarEstavel(b))),
    pendencias: manifesto.pendencias,
  };
}

function validarTotais(manifesto) {
  const bloqueios = [];
  const t = manifesto.totais || {};
  const camposInteiros = [
    'grupos', 'projecoes', 'incluidas', 'excluidas', 'revisar',
    'valorDocumentalCentavos', 'valorAlocadoCentavos', 'receitaServicoCentavos',
    'receitaComercioCentavos', 'receitaLiquidaCentavos', 'baseExcluidaCentavos',
    'baseEmRevisaoCentavos',
  ];
  if (!Array.isArray(manifesto.projecoes) || !Array.isArray(manifesto.pendencias)
      || camposInteiros.some((campo) => !Number.isInteger(t[campo]))) {
    bloqueios.push({ codigo: 'CONTRATO_DE_PROJECOES_INCOMPLETO' });
    return bloqueios;
  }
  if (manifesto.projecoes.some((item) => item?.versaoContrato !== 'projecao-faturamento.v1')) {
    bloqueios.push({ codigo: 'CONTRATO_DE_PROJECAO_INVALIDO' });
  }
  const incluidas = manifesto.projecoes.filter((item) => item.decisao === 'incluir');
  const excluidas = manifesto.projecoes.filter((item) => item.decisao === 'excluir');
  const revisar = manifesto.projecoes.filter((item) => item.decisao === 'revisar');
  const grupos = new Set(manifesto.projecoes.map((item) => item.grupoId));
  if (t.projecoes !== manifesto.projecoes.length || t.grupos !== grupos.size
      || t.incluidas !== incluidas.length || t.excluidas !== excluidas.length || t.revisar !== revisar.length) {
    bloqueios.push({ codigo: 'CONTADORES_DE_PROJECAO_DIVERGENTES' });
  }
  if (manifesto.estado !== 'completo') bloqueios.push({ codigo: 'MANIFESTO_COM_PENDENCIAS' });
  if (Number(t.valorDocumentalCentavos) !== Number(t.valorAlocadoCentavos)) bloqueios.push({ codigo: 'CENTAVOS_NAO_CONSERVADOS' });
  const alocado = manifesto.projecoes.reduce((soma, item) => soma + Number(item.valorBaseCentavos || 0), 0);
  if (alocado !== t.valorAlocadoCentavos) bloqueios.push({ codigo: 'VALOR_ALOCADO_DIVERGENTE', esperado: t.valorAlocadoCentavos, encontrado: alocado });
  if (Number(t.revisar) > 0 || revisar.length) bloqueios.push({ codigo: 'PROJECAO_REQUER_REVISAO' });
  if ((manifesto.pendencias || []).length) bloqueios.push({ codigo: 'PENDENCIAS_BLOQUEANTES', quantidade: manifesto.pendencias.length });
  const receita = incluidas.reduce((soma, item) => soma + item.valorProjetadoCentavos, 0);
  if (receita !== Number(t.receitaLiquidaCentavos)) bloqueios.push({ codigo: 'RECEITA_LIQUIDA_DIVERGENTE', esperado: t.receitaLiquidaCentavos, encontrado: receita });
  const servico = incluidas.filter((item) => item.familia === 'servico').reduce((soma, item) => soma + item.valorProjetadoCentavos, 0);
  const comercio = incluidas.filter((item) => item.familia === 'comercio').reduce((soma, item) => soma + item.valorProjetadoCentavos, 0);
  const baseExcluida = excluidas.reduce((soma, item) => soma + Number(item.valorBaseCentavos || 0), 0);
  const baseRevisao = revisar.reduce((soma, item) => soma + Number(item.valorBaseCentavos || 0), 0);
  if (servico !== t.receitaServicoCentavos || comercio !== t.receitaComercioCentavos
      || baseExcluida !== t.baseExcluidaCentavos || baseRevisao !== t.baseEmRevisaoCentavos) {
    bloqueios.push({ codigo: 'TOTAIS_POR_DECISAO_DIVERGENTES' });
  }
  const competenciasCalculadas = {};
  for (const item of incluidas) {
    if (!competenciasCalculadas[item.competencia]) competenciasCalculadas[item.competencia] = { servicoCentavos: 0, comercioCentavos: 0, totalCentavos: 0 };
    competenciasCalculadas[item.competencia][item.familia === 'servico' ? 'servicoCentavos' : 'comercioCentavos'] += item.valorProjetadoCentavos;
    competenciasCalculadas[item.competencia].totalCentavos += item.valorProjetadoCentavos;
  }
  if (serializarEstavel(competenciasCalculadas) !== serializarEstavel(manifesto.porCompetencia || {})) {
    bloqueios.push({ codigo: 'COMPETENCIAS_DIVERGENTES' });
  }
  return bloqueios;
}

function criarPlanoStaging(manifesto, { chaveExecucao, agora = () => new Date() } = {}) {
  if (manifesto?.versaoContrato !== 'manifesto-projecoes.v1') throw new Error('IMPORTADOR_V2_STAGING_MANIFESTO_INVALIDO');
  const chave = String(chaveExecucao || '').trim();
  if (!chave) throw new Error('IMPORTADOR_V2_STAGING_CHAVE_AUSENTE');
  const semantico = conteudoSemantico(manifesto);
  const payloadHash = hash(serializarEstavel(semantico));
  const bloqueios = validarTotais(manifesto);
  const criadoEm = agora().toISOString();
  return Object.freeze({
    id: `stg_${hash(`${manifesto.tenantId}|${manifesto.empresaId}|${chave}|${payloadHash}`).slice(0, 24)}`,
    tenantId: manifesto.tenantId,
    empresaId: manifesto.empresaId,
    chaveExecucao: chave,
    manifestoProjecoesId: manifesto.id,
    payloadHash,
    estado: bloqueios.length ? 'bloqueado' : 'pronto',
    bloqueios: Object.freeze(bloqueios),
    totais: manifesto.totais,
    payload: manifesto,
    criadoEm,
    atualizadoEm: criadoEm,
  });
}

module.exports = { criarPlanoStaging, conteudoSemantico, serializarEstavel, validarTotais };
