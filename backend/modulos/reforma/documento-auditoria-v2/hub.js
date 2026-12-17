/**
 * Hub PDF Auditoria v2 — tipagem A/B/C (mesma lógica do módulo Auditoria Fiscal).
 * Checklist: docs/modulos/REFORMA_PDF_AUDITORIA_V2.md
 */
'use strict';

const { montarPaginas, idsAtivos, listarBlocos } = require('./montar');
const { carregarEmpresaLeve } = require('../documento-v2/empresa-leve-v2');
const { carregarFaturamentoLeve } = require('../documento-v2/faturamento-leve-v2');
const { carregarAuditoriaFiscalLeve } = require('./af-leve-v2');

async function ctxAuditoria(empresa, tenantSlug, opts = {}) {
  const faturamento = opts.faturamento
    || await carregarFaturamentoLeve(empresa.id, {});
  const auditoriaFiscal = opts.auditoriaFiscal
    || await carregarAuditoriaFiscalLeve({ empresa, faturamento, pool: opts.pool });
  return {
    empresaNome: empresa.nome,
    empresa,
    tenantSlug,
    faturamento,
    auditoriaFiscal,
    _opts: opts,
  };
}

/**
 * @returns {{ pageHtml, styleHtml, ids, empresaNome, nItens, nDivergencias } | null}
 */
async function montarAnexo(userId, empresaId, tenantSlug, opts = {}) {
  const empresa = opts.empresa || await carregarEmpresaLeve(userId, empresaId);
  if (!empresa) return null;
  const ctx = await ctxAuditoria(empresa, tenantSlug, opts);
  const { pageHtml, styleHtml, ids, tema } = await montarPaginas({
    tenantSlug,
    ctx,
    tema: opts.tema,
  });
  const itens = ctx.auditoriaFiscal?.itens || [];
  const nDivergencias = itens.filter((it) => it?.tipagem?.tipo).length;
  return {
    pageHtml,
    styleHtml,
    ids,
    empresaNome: empresa.nome,
    nItens: itens.length,
    nDivergencias,
    nGaps: nDivergencias, // compat meta antiga
    temaFonte: tema?._fonte,
  };
}

module.exports = {
  montarAnexo,
  montarPaginas,
  idsAtivos,
  listarBlocos,
  ctxAuditoria,
};
