'use strict';

const path = require('path');

const ARQUIVO = path.resolve(
  __dirname,
  '../../../data/auditoria_fiscal/V3/operacoes_servicos/codigo_servico_x_cnae_municipios.json'
);

let cache = null;

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function normalizarItemLc116(valor) {
  const codigo = digitos(valor);
  if (!codigo) return null;
  if (codigo.length === 3) return codigo.padStart(4, '0');
  if (codigo.length >= 4) return codigo.slice(0, 4);
  return null;
}

function carregar() {
  if (cache) return cache;
  // Fonte local, versionada e imutável em runtime. Não acessa banco nem tenant.
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const bruto = require(ARQUIVO);
  const porItem = new Map();
  const porTribNac = new Map();

  for (const secao of bruto.secoes || []) {
    for (const item of secao.itens || []) {
      const itemLc116 = normalizarItemLc116(item.item_lc116);
      if (!itemLc116) continue;
      const cnaes = new Map();
      const municipios = [];
      for (const [municipio, linhas] of Object.entries(item.prefeitura || {})) {
        if (!Array.isArray(linhas) || !linhas.length) continue;
        municipios.push(municipio);
        for (const linha of linhas) {
          const cnae = digitos(linha?.cnae).slice(0, 7);
          if (!cnae) continue;
          if (!cnaes.has(cnae)) cnaes.set(cnae, {
            codigo: cnae,
            descricao: linha.descricao || null,
            municipios: [],
          });
          cnaes.get(cnae).municipios.push(municipio);
        }
      }
      const registro = Object.freeze({
        itemLc116,
        descricao: item.descricao_item || null,
        cnaes: Object.freeze([...cnaes.values()].map((entrada) => Object.freeze({
          ...entrada,
          municipios: Object.freeze([...new Set(entrada.municipios)].sort()),
        }))),
        municipios: Object.freeze([...new Set(municipios)].sort()),
      });
      porItem.set(itemLc116, registro);
      for (const desdobro of item.desdobros || []) {
        const codigo = digitos(desdobro?.cTribNac);
        if (codigo) porTribNac.set(codigo, registro);
      }
    }
  }

  cache = Object.freeze({
    arquivo: ARQUIVO,
    tema: bruto.tema,
    versao: bruto.versao,
    geradoEm: bruto.gerado_em,
    porItem,
    porTribNac,
  });
  return cache;
}

function buscar({ itemLc116, codigoServico } = {}) {
  const fonte = carregar();
  const tribNac = digitos(codigoServico);
  if (tribNac.length >= 6 && fonte.porTribNac.has(tribNac)) {
    return fonte.porTribNac.get(tribNac);
  }
  const item = normalizarItemLc116(itemLc116 || codigoServico);
  return item ? fonte.porItem.get(item) || null : null;
}

module.exports = { carregar, buscar, normalizarItemLc116, ARQUIVO };
