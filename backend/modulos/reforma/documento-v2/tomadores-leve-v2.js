/**
 * Top tomadores (clientes) — carga leve p/ PDF v2.
 * Reusa reforma-perfil (mesma janela RBT12 / ranking por qtd de notas).
 */
'use strict';

const { pool } = require('../../../config/database');
const reformaPerfil = require('../reforma-perfil.service');

/**
 * @param {number} empresaId
 * @param {{ janela?: string[], naturezaCache?: Map }} [opts]
 */
async function carregarTopTomadoresLeve(empresaId, opts = {}) {
  const id = Number(empresaId);
  if (!id) return null;

  const janela = Array.isArray(opts.janela) ? opts.janela.map((c) => String(c)) : [];
  const naturezaCache = opts.naturezaCache || new Map();

  try {
    const top = await reformaPerfil.listarTopTomadores(pool, id, 10, {
      competencias: janela.length ? janela : undefined,
      naturezaCache,
    });
    return {
      venda: top?.venda || [],
      servico: top?.servico || [],
      mistos: !!(top?.mistos),
      somaCredita: top?.somaCredita || 0,
      janela: top?.janela || janela,
      naturezaCache: top?.naturezaCache || naturezaCache,
    };
  } catch (err) {
    return {
      venda: [],
      servico: [],
      mistos: false,
      somaCredita: 0,
      janela,
      naturezaCache,
      erro: err.message || String(err),
    };
  }
}

module.exports = { carregarTopTomadoresLeve };
