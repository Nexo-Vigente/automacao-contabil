/**
 * Carga leve — tipagem A/B/C do módulo Auditoria Fiscal.
 * Mesma lógica do painel/laudo (af-auditoria.service); sem reinventar tipagem.
 * Bases de tipagem = mapas v2 (pref + IBGE), não o ncm_redutor.
 */
'use strict';

const { pool } = require('../../../config/database');
const af = require('../../auditoria-fiscal/af-auditoria.service');
const maps = require('../../auditoria-fiscal/af-maps');
const mapsV2 = maps.criarInstanciaIsolada('v2');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/** Shape que o motor AF espera (cnae_fiscal + secundários). */
function empresaParaAf(empresa) {
  if (empresa?.raw && (empresa.raw.cnae_fiscal || empresa.raw.cnae_principal)) {
    return empresa.raw;
  }
  const ativs = Array.isArray(empresa?.atividades) ? empresa.atividades : [];
  const principal = ativs.find((a) => a.principal) || ativs[0] || null;
  const secundarios = ativs
    .filter((a) => a && (!principal || onlyDigits(a.codigo) !== onlyDigits(principal.codigo)))
    .map((a) => ({
      codigo: a.codigo,
      descricao: a.descricao || null,
    }));
  return {
    id: empresa?.id,
    razao_social: empresa?.razao || empresa?.nome || null,
    nome_fantasia: empresa?.fantasia || null,
    cnpj: empresa?.cnpj || null,
    municipio: empresa?.municipio || null,
    uf: empresa?.uf || null,
    regime_tributario: empresa?.regime || null,
    anexos_simples_efetivos: empresa?.anexos || null,
    anexos_simples_manual: empresa?.anexos || null,
    cnae_fiscal: empresa?.cnae_principal || principal?.codigo || null,
    cnae_fiscal_descricao: empresa?.cnae_descricao || principal?.descricao || null,
    cnaes_secundarios: secundarios,
  };
}

function compsDoFaturamento(faturamento) {
  const set = new Set();
  for (const m of faturamento?.meses || []) {
    const c = String(m.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (c.length === 6) set.add(c);
  }
  const pa = String(faturamento?.pa || '').replace(/\D/g, '').slice(0, 6);
  if (pa.length === 6) set.add(pa);
  return [...set].sort();
}

/**
 * @param {{
 *   empresa: object,
 *   faturamento?: object|null,
 * }} p
 */
async function carregarAuditoriaFiscalLeve(p = {}) {
  const empresa = p.empresa || {};
  const id = Number(empresa.id);
  if (!id) {
    return {
      vazio: true,
      cards: { ok: {}, A: {}, B: {}, C: {} },
      itens: [],
      planoAcao: [],
      inconsistencias: [],
      resumo: {},
      notasLidas: 0,
    };
  }

  const comps = compsDoFaturamento(p.faturamento);
  const empAf = empresaParaAf(empresa);

  // Instância v2 isolada: não alterna o singleton v1 do painel em volta de um
  // `await`; contextos concorrentes mantêm caches e modos independentes.
  const db = p.pool || pool;
  const resultado = await af.auditarEmpresa(db, id, empAf, {
    // Totais/cards continuam sobre todo o universo; o detalhe retornado pelo
    // motor fica limitado para não materializar dezenas de milhares de itens
    // no HTML/PDF da Reforma.
    listaCompleta: false,
    ...(comps.length ? { competencias: comps } : {}),
    mapsAdapter: mapsV2,
  });
  const meta = mapsV2.metaMapasAtivos();

  return {
    vazio: false,
    ...resultado,
    empresaAf: empAf,
    mapas: meta,
  };
}

module.exports = {
  carregarAuditoriaFiscalLeve,
  empresaParaAf,
  compsDoFaturamento,
};
