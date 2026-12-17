/**
 * Top fornecedores — carga leve p/ PDF v2.
 * Notas tomadas (empresa = destinatário), janela RBT12.
 */
'use strict';

const { pool } = require('../../../config/database');
const reformaPerfil = require('../reforma-perfil.service');

/**
 * @param {number} empresaId
 * @param {{ janela?: string[], naturezaCache?: Map }} [opts]
 */
async function carregarTopFornecedoresLeve(empresaId, opts = {}) {
  const id = Number(empresaId);
  if (!id) return null;

  const janela = Array.isArray(opts.janela) ? opts.janela.map((c) => String(c)) : [];
  const naturezaCache = opts.naturezaCache || new Map();

  try {
    const top = await reformaPerfil.listarTopFornecedores(pool, id, 10, {
      competencias: janela.length ? janela : undefined,
      naturezaCache,
    });
    return {
      compra: top?.compra || [],
      servico: top?.servico || [],
      mistos: !!(top?.mistos),
      janela: top?.janela || janela,
      naturezaCache: top?.naturezaCache || naturezaCache,
    };
  } catch (err) {
    return {
      compra: [],
      servico: [],
      mistos: false,
      janela,
      erro: err.message || String(err),
    };
  }
}

module.exports = { carregarTopFornecedoresLeve };
