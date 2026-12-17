/**
 * Crédito nas compras (estimativa) — carga leve p/ PDF v2.
 * Reusa reforma-perfil.estimarCreditoTomadoCompras.
 */
'use strict';

const { pool } = require('../../../config/database');
const reformaPerfil = require('../reforma-perfil.service');

/**
 * @param {number} empresaId
 * @param {{ janela?: string[], naturezaCache?: Map }} [opts]
 */
async function carregarCreditoComprasLeve(empresaId, opts = {}) {
  const id = Number(empresaId);
  if (!id) {
    return { semNotas: true, temCredito: false, linhas: [], totais: [], rates: [] };
  }

  const janela = Array.isArray(opts.janela) ? opts.janela.map((c) => String(c)) : [];
  const naturezaCache = opts.naturezaCache || new Map();

  try {
    return await reformaPerfil.estimarCreditoTomadoCompras(pool, id, {
      competencias: janela.length ? janela : undefined,
      naturezaCache,
    });
  } catch (err) {
    return {
      semNotas: true,
      temCredito: false,
      linhas: [],
      totais: [],
      rates: [],
      erro: err.message || String(err),
    };
  }
}

module.exports = { carregarCreditoComprasLeve };
