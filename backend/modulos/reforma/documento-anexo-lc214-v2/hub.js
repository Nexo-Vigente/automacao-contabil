/**
 * Hub — Anexo LC 214 (folhas do artigo). Páginas separadas, acima da auditoria.
 * 1 card por atividade (ramo): artigo completo → trecho do cliente → tese.
 */
'use strict';

const { montarPaginas, idsAtivos, listarBlocos } = require('./montar');
const {
  cardsPorAtividade,
  carregarTextosArtigos,
} = require('./lei-lc214-texto');
const { teseParaArtigo, teseParaRamo } = require('./tese-catalogo-v2');
const { condicoesDoArtigo } = require('./condicoes-catalogo-v2');
const { carregarEmpresaLeve } = require('../documento-v2/empresa-leve-v2');

function ctxAnexoLc214({ empresa, enquadramentoLeve, tenantSlug }) {
  const meta = cardsPorAtividade(enquadramentoLeve, {
    temTese: (art, cnae) => !!teseParaArtigo(art, [cnae]),
  });

  const artigos = carregarTextosArtigos(meta).map((art, i) => {
    const m = meta[i] || {};
    const ramo = {
      cnae: m.cnae,
      cnaeNome: m.cnaeNome,
      perfilId: m.perfilId,
      perfilNome: m.perfilNome,
      baseLegal: m.baseLegal,
      resumoTecnico: m.resumoTecnico,
      fatorAliquota: m.fatorAliquota,
      artigos: m.redutor ? [m.num, ...(m.relacionados || [])] : ['14', '16', '18'],
      artigoPrincipal: m.num,
    };
    const tese = teseParaRamo(ramo);
    const condicoes = condicoesDoArtigo(m.num, { perfilId: m.perfilId, cnae: m.cnae });
    // Propaga inciso do bloco para a âncora da tese na lei
    if (tese && !tese.inciso && condicoes?.inciso) {
      tese.inciso = condicoes.inciso;
    }
    return {
      ...art,
      relacionados: m.relacionados || art.relacionados || [],
      cnae: m.cnae,
      cnaeNome: m.cnaeNome,
      receitaEmissao: m.receitaEmissao || 0,
      semFaturamento: !!m.semFaturamento,
      tese,
      condicoes,
    };
  });

  return {
    empresaNome: empresa?.nome,
    empresa,
    tenantSlug,
    enquadramentoLeve,
    anexoLc214: {
      artigos,
      nums: [...new Set(artigos.map((m) => m.num))],
      nAtividades: artigos.length,
    },
  };
}

async function montarAnexo(userId, empresaId, tenantSlug, opts = {}) {
  const empresa = opts.empresa || await carregarEmpresaLeve(userId, empresaId);
  if (!empresa) return null;

  const ctx = ctxAnexoLc214({
    empresa,
    enquadramentoLeve: opts.enquadramentoLeve || null,
    tenantSlug,
  });

  const { pageHtml, styleHtml, ids, tema } = await montarPaginas({
    tenantSlug,
    ctx,
    tema: opts.tema,
  });

  return {
    pageHtml,
    styleHtml,
    ids,
    nums: ctx.anexoLc214.nums,
    nAtividades: ctx.anexoLc214.nAtividades,
    empresaNome: empresa.nome,
    temaFonte: tema?._fonte,
  };
}

module.exports = {
  montarAnexo,
  montarPaginas,
  ctxAnexoLc214,
  idsAtivos,
  listarBlocos,
};
